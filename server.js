// The web server. Start it with: npm start
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as store from './src/store.js';
import { readInspection } from './src/workbook.js';
import { compareItem, needsAI, needsDecision, summary, todoList } from './src/compare.js';
import { RATINGS, LABELS } from './src/rules.js';
import { suggestLabels, comparePhotos } from './src/ai.js';
import { AIError, PROVIDERS, connected, isConnected, modelFor, pickProvider } from './src/providers.js';
import { buildReport } from './src/report.js';

try { process.loadEnvFile(path.join(import.meta.dirname, '.env')); } catch { /* no .env yet: the app still runs without AI */ }

const PORT = Number(process.env.PORT) || 3000;
const REPORT = process.env.REPORT_FILE || path.join(import.meta.dirname, 'report', 'report.html');
const app = express();
app.use(express.json());
app.use(express.static(path.join(import.meta.dirname, 'public')));

class Problem extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function findItem(req) {
  const item = store.item(req.params.id);
  if (!item) throw new Problem('That item isn’t in this inspection.', 404);
  return item;
}

// The AI in use now, or null if no key has been added.
const currentAI = () => pickProvider(store.settings.ai);
// An item waits for the AI if it has no suggestion, or only one from a different AI.
const waitsForAI = (item) => needsAI(item) && !item.decision && item.suggestion?.by !== currentAI();

// What the screens need: the record, plus what changed for each item.
function view() {
  const inspection = store.get();
  if (!inspection) return null;
  return {
    ...inspection,
    summary: summary(inspection.items),
    todo: todoList(inspection.items).map((i) => i.id),
    items: inspection.items.map((i) => ({ ...i, change: compareItem(i), needsAI: needsAI(i), needsDecision: needsDecision(i), waitsForAI: waitsForAI(i) })),
  };
}

// The address a phone can use. Wi-Fi and Ethernet come before VPNs and virtual networks.
const phoneAddress = () => {
  const real = /^(en|eth|wl|wi-?fi)/i;
  const address = Object.entries(os.networkInterfaces())
    .sort(([a], [b]) => real.test(b) - real.test(a))
    .flatMap(([, list]) => list)
    .find((n) => n.family === 'IPv4' && !n.internal)?.address;
  return address ? `http://${address}:${PORT}` : null;
};

// The keys themselves never leave the server.
const setup = () => ({
  ratings: RATINGS,
  labels: LABELS,
  phone: phoneAddress(),
  ai: currentAI(),
  ais: Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name, model: modelFor(id), connected: isConnected(id) })),
});
app.get('/api/setup', (req, res) => res.json(setup()));

// Someone picks which AI to use.
app.put('/api/ai', (req, res) => {
  const { id } = req.body;
  if (!isConnected(id)) throw new Problem('That AI has no key yet. Add its key to the .env file and restart the app.');
  store.saveSettings({ ai: id });
  res.json({ setup: setup(), inspection: view() });
});
app.get('/api/inspection', (req, res) => res.json(view()));

// Step 1: load the Excel file.
app.post('/api/load', express.raw({ type: () => true, limit: '10mb' }), async (req, res) => {
  let next;
  try { next = await readInspection(req.body); } catch (e) { throw new Problem(e.message); }
  store.replace(next);
  res.json(view());
});

// Step 2: the move-out walk-through.
app.put('/api/items/:id/move-out', (req, res) => {
  const item = findItem(req);
  const { rating, note = '' } = req.body;
  if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) throw new Problem('Choose a rating from 1 to 5.');
  const next = { rating, note: String(note).trim().slice(0, 500) };
  const changed = item.moveOut?.rating !== next.rating || item.moveOut?.note !== next.note;
  item.moveOut = next;
  // The old label was based on the old rating and note, so it no longer counts.
  if (changed) { item.suggestion = null; item.decision = null; }
  store.save();
  res.json(view());
});

app.post('/api/items', (req, res) => {
  const inspection = store.get();
  if (!inspection) throw new Problem('Load the Excel file first.');
  const what = String(req.body.what ?? '').trim();
  const room = String(req.body.room ?? '').trim();
  if (!what || !room) throw new Problem('Give the item a name and a room.');
  const id = Math.max(...inspection.items.map((i) => i.id)) + 1;
  inspection.items.push({ id, room, what, age: '', moveIn: null, moveOut: null, photos: {}, suggestion: null, decision: null });
  store.save();
  res.json(view());
});

app.put('/api/items/:id/photos/:when', express.raw({ type: 'image/jpeg', limit: '8mb' }), (req, res) => {
  const item = findItem(req);
  if (!['moveIn', 'moveOut'].includes(req.params.when)) throw new Problem('Unknown photo.');
  if (!Buffer.isBuffer(req.body) || req.body[0] !== 0xff || req.body[1] !== 0xd8) throw new Problem('That isn’t a JPEG photo.');
  store.savePhoto(item, req.params.when, req.body);
  store.save();
  res.json(view());
});
app.delete('/api/items/:id/photos/:when', (req, res) => {
  store.removePhoto(findItem(req), req.params.when);
  store.save();
  res.json(view());
});
app.get('/photos/:name', (req, res) => {
  const file = store.photoPath(req.params.name);
  if (!fs.existsSync(file)) throw new Problem('That photo isn’t here any more.', 404);
  res.sendFile(file);
});

// Step 3: the AI suggests, a person decides.
app.post('/api/suggest', async (req, res) => {
  if (!store.get()) throw new Problem('Load the Excel file first.');
  const ai = currentAI();
  if (!ai) throw new Problem('No AI is connected. Add a key to the .env file and restart, or choose the labels yourself.');
  const waiting = store.get().items.filter(waitsForAI);
  if (waiting.length === 0) return res.json({ inspection: view(), ai, checked: 0, caught: [] });
  const sent = new Map(waiting.map((i) => [i.id, JSON.stringify(i.moveOut)]));
  const { results, caught } = await suggestLabels(waiting, ai);
  for (const [id, suggestion] of results) {
    const item = store.item(id);
    // Skip it if someone edited the item while the AI was reading.
    if (item && JSON.stringify(item.moveOut) === sent.get(id)) item.suggestion = suggestion;
  }
  store.save();
  return res.json({ inspection: view(), ai, checked: waiting.length, caught });
});

app.put('/api/items/:id/decision', (req, res) => {
  const item = findItem(req);
  const { label, reason = '', seen } = req.body;
  // The screen says which rating and note the person was looking at. If someone has
  // changed them since, on the phone for example, the person has to look again.
  if (!item.moveOut || seen?.rating !== item.moveOut.rating || seen?.note !== item.moveOut.note) {
    throw new Problem(`${item.what} was changed on another screen. Here is the latest. Choose the label again.`, 409);
  }
  if (label !== null && !Object.hasOwn(LABELS, label)) throw new Problem('Choose one of the three labels.');
  const { status } = compareItem(item);
  if (status !== 'worse' && status !== 'same') throw new Problem('This item doesn’t need a label.');
  if (status === 'worse' && label === null) throw new Problem('This item got worse, so it needs a label.');
  const agreed = Boolean(item.suggestion?.ok) && item.suggestion.label === label;
  item.decision = { label, reason: String(reason).trim().slice(0, 300) || (agreed && label ? item.suggestion.reason : ''), agreed };
  store.save();
  res.json(view());
});
app.delete('/api/items/:id/decision', (req, res) => {
  findItem(req).decision = null;
  store.save();
  res.json(view());
});

app.post('/api/items/:id/compare-photos', async (req, res) => {
  const item = findItem(req);
  const ai = currentAI();
  if (!ai) throw new Problem('No AI is connected, so it can’t look at photos.');
  const { moveIn, moveOut } = item.photos;
  if (!moveIn || !moveOut) throw new Problem('This item needs a photo from both dates first.');
  const photoCheck = await comparePhotos(item, store.readPhoto(moveIn), store.readPhoto(moveOut), ai);
  if (item.photos.moveIn === moveIn && item.photos.moveOut === moveOut) item.photoCheck = photoCheck;
  store.save();
  res.json(view());
});

// Step 4: the report.
app.get('/report', (req, res) => {
  if (!store.get()) throw new Problem('Load the Excel file first.');
  res.send(buildReport(store.get()));
});
app.post('/api/report', (req, res) => {
  const { undecided, todo } = summary(store.get()?.items ?? []);
  if (!store.get() || undecided || todo) throw new Problem('Finish the inspection and choose every label first.');
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, buildReport(store.get()));
  res.json({ file: path.relative(import.meta.dirname, REPORT) });
});

// How the AI did on the test set (made by: npm run check-ai).
app.get('/api/ai-results', (req, res) => {
  const file = path.join(import.meta.dirname, 'tests', 'ai-results.json');
  res.json(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);
});

app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
  if (error instanceof Problem) return res.status(error.status).json({ error: error.message });
  if (error instanceof AIError) return res.status(502).json({ error: error.message });
  console.error(error);
  return res.status(500).json({ error: error.message || 'Something went wrong. Try again.' });
});

app.listen(PORT, (error) => {
  if (error) {
    console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Close the other app, or put PORT=3001 in .env and start again.` : error.message);
    process.exit(1);
  }
  console.log(`Open http://localhost:${PORT} on this computer.`);
  if (phoneAddress()) console.log(`On a phone on the same Wi-Fi, open ${phoneAddress()}`);
  const names = connected().map((id) => `${PROVIDERS[id].name} (${modelFor(id)})`).join(', ');
  console.log(names ? `AI connected: ${names}. Using ${PROVIDERS[currentAI()].name}.` : 'No AI is connected yet. Add a key for Claude, Gemini, ChatGPT or Groq to .env, then restart.');
});
