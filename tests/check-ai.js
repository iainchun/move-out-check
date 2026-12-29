// Measures how well the AI does. Runs the real AI on a test set with a written
// answer key, then saves every result, right or wrong. Run with: npm run check-ai
import fs from 'node:fs';
import path from 'node:path';
import { readInspection, readMoveOutTab } from '../src/workbook.js';
import { needsAI } from '../src/compare.js';
import { suggestLabels, aiReady, model } from '../src/ai.js';

const here = (name) => path.join(import.meta.dirname, name);
try { process.loadEnvFile(here('../.env')); } catch { /* no .env */ }
if (!aiReady()) { console.error('Add ANTHROPIC_API_KEY to .env first.'); process.exit(1); }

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

const { results, caught } = await suggestLabels(items);
const cases = items.map((i) => {
  const r = results.get(i.id);
  const got = r.ok ? r.label ?? 'none' : 'failed the checks';
  return {
    id: i.id, what: i.what, note: i.moveOut.note, expected: i.key.expected, got,
    right: got === i.key.expected, alsoOk: (i.key.alsoOk ?? []).includes(got),
    closeCall: r.otherLabel, evidence: r.evidence, reason: r.reason,
  };
});
const right = cases.filter((c) => c.right).length;
const alsoOk = cases.filter((c) => c.alsoOk).length;
fs.writeFileSync(here('ai-results.json'), JSON.stringify({ date: new Date().toISOString().slice(0, 10), model: model(), total: cases.length, right, alsoOk, caught, cases }, null, 2));

for (const c of cases) console.log(`${c.right ? 'right ' : c.alsoOk ? 'also ok' : 'WRONG '} ${c.what}: expected ${c.expected}, got ${c.got}`);
console.log(`\n${right} of ${cases.length} matched the answer key. ${alsoOk} more chose a label the key also accepts. The checks caught ${caught.length} bad answers.`);
