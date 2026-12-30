// Measures how well each AI does. Runs every AI that has a key on the same test set,
// compares it with a written answer key, and saves every result, right or wrong.
// All of them:   npm run check-ai
// Just one:      npm run check-ai -- gemini
import fs from 'node:fs';
import path from 'node:path';
import { readInspection, readMoveOutTab } from '../src/workbook.js';
import { needsAI } from '../src/compare.js';
import { suggestLabels } from '../src/ai.js';
import { PROVIDERS, connected, isConnected, modelFor } from '../src/providers.js';

const here = (name) => path.join(import.meta.dirname, name);
try { process.loadEnvFile(here('../.env')); } catch { /* no .env */ }
const only = process.argv[2];
if (only && !isConnected(only)) { console.error(`“${only}” has no key in .env. Choose from: ${connected().join(', ') || 'none yet'}.`); process.exit(1); }
const testing = only ? [only] : connected();
if (testing.length === 0) { console.error('Add a key for Claude, Gemini, ChatGPT or Groq to .env first.'); process.exit(1); }

const key = JSON.parse(fs.readFileSync(here('answer-key.json'), 'utf8'));
const file = fs.readFileSync(here('../samples/project-2-sample-data.xlsx'));
const moveOut = await readMoveOutTab(file);

// The items from the brief that the AI has to read, plus extra made-up ones.
const items = (await readInspection(file)).items
  .map((i) => ({ ...i, moveOut: moveOut.find((o) => o.id === i.id), key: key.fromTheBrief[i.id] }))
  .filter(needsAI);
key.extra.forEach((e, n) => items.push({
  id: 101 + n, room: e.room, what: e.what, age: e.age, photos: {},
  moveIn: { rating: e.in[0], note: e.in[1] }, moveOut: { rating: e.out[0], note: e.out[1] }, key: e,
}));

const resultsFile = here('ai-results.json');
const saved = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : { runs: {} };

for (const by of testing) {
  const { name } = PROVIDERS[by];
  console.log(`\n${name} (${modelFor(by)})`);
  let run;
  try { run = await suggestLabels(items, by); } catch (error) {
    console.log(`Not tested. ${error.message}`);
    process.exitCode = 1;
    continue;
  }
  const cases = items.map((i) => {
    const r = run.results.get(i.id);
    const got = r.ok ? r.label ?? 'none' : 'Failed the checks';
    return {
      id: i.id, what: i.what, note: i.moveOut.note, expected: i.key.expected, got,
      right: got === i.key.expected, alsoOk: (i.key.alsoOk ?? []).includes(got),
      closeCall: r.otherLabel, evidence: r.evidence, reason: r.reason,
    };
  });
  const right = cases.filter((c) => c.right).length;
  const alsoOk = cases.filter((c) => c.alsoOk).length;
  saved.runs[by] = { name, model: modelFor(by), date: new Date().toISOString().slice(0, 10), total: cases.length, right, alsoOk, caught: run.caught, cases };
  fs.writeFileSync(resultsFile, JSON.stringify(saved, null, 2));

  for (const c of cases) console.log(`${c.right ? 'right  ' : c.alsoOk ? 'also ok' : 'WRONG  '} ${c.what}: expected ${c.expected}, got ${c.got}`);
  console.log(`${name}: ${right} of ${cases.length} matched the answer key. ${alsoOk} more chose a label the key also accepts. The checks caught ${run.caught.length} bad answers.`);
}
