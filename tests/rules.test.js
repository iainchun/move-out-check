// Tests for the parts that don't use AI, and for the checks on AI answers.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readInspection, readMoveOutTab } from '../src/workbook.js';
import { compareItem, needsAI, needsDecision, summary, todoList } from '../src/compare.js';
import { checkAnswer, checkPhotoAnswer } from '../src/checks.js';
import { suggestLabels } from '../src/ai.js';

const file = fs.readFileSync(path.join(import.meta.dirname, '../samples/project-2-sample-data.xlsx'));

async function filledIn() {
  const inspection = await readInspection(file);
  const out = await readMoveOutTab(file);
  for (const item of inspection.items) {
    const { rating, note } = out.find((o) => o.id === item.id);
    item.moveOut = { rating, note };
  }
  return inspection;
}
const ids = (items) => items.map((i) => i.id);
const good = (item, more = {}) => ({
  id: item.id, new_problem: true, label: 'damage', other_label: 'none',
  evidence: item.moveOut.note, reason: 'The note describes a new mark.', ...more,
});

test('loads the move-in record, the unit and the dates', async () => {
  const i = await readInspection(file);
  assert.equal(i.items.length, 26);
  assert.deepEqual([i.unit, i.building, i.movedIn, i.movedOut], ['210', 'Maple Court', '2024-09-01', '2026-12-15']);
  assert.equal(i.items.find((x) => x.id === 22).moveIn.rating, null);
  assert.deepEqual(i.warnings, []);
});

test('refuses a file that isn’t a workbook', async () => {
  await assert.rejects(readInspection(Buffer.from('hello')), /couldn’t be opened/);
});

test('sorts all 26 items the way the brief’s rules say', async () => {
  const { items } = await filledIn();
  const by = (s) => ids(items.filter((i) => compareItem(i).status === s));
  assert.deepEqual(by('worse'), [2, 3, 4, 5, 6, 7, 9, 11, 13, 14, 15, 17, 18, 19, 20, 23, 24, 25]);
  assert.deepEqual(by('better'), [12]);
  assert.deepEqual(by('same'), [1, 8, 10, 16, 21]);
  assert.deepEqual(by('cannot'), [22, 26]);
  assert.equal(summary(items).todo, 0);
});

test('also sends same-rated items with a note to the AI (the chipped sink)', async () => {
  const { items } = await filledIn();
  assert.deepEqual(ids(items.filter((i) => needsAI(i) && compareItem(i).status === 'same')), [8, 16]);
});

test('a missing rating is never treated as better or worse', () => {
  const item = { id: 1, moveIn: { rating: null, note: '' }, moveOut: { rating: 1, note: 'x' } };
  assert.equal(compareItem(item).status, 'cannot');
  assert.equal(needsDecision(item), false);
});

test('a same-rated item with a move-out note can’t slip through unread', async () => {
  const { items } = await filledIn();
  const sink = items.find((i) => i.id === 16);
  assert.equal(needsDecision(sink), true); // nobody has read the note yet
  assert.equal(needsDecision({ ...sink, suggestion: { ok: true, newProblem: false, label: null } }), false);
  assert.equal(needsDecision({ ...sink, suggestion: { ok: true, newProblem: true, label: 'damage' } }), true);
  assert.equal(needsDecision({ ...sink, decision: { label: null } }), false);
  assert.equal(needsDecision(items.find((i) => i.id === 1)), false); // same rating, no note
});

test('unsafe items go on the to-do list first, whatever their label', async () => {
  const { items } = await filledIn();
  items.find((i) => i.id === 3).decision = { label: 'damage' };
  items.find((i) => i.id === 7).decision = { label: 'maintenance' };
  assert.deepEqual(ids(todoList(items)), [3, 25, 7]);
});

test('checks pass a good answer', async () => {
  const item = (await filledIn()).items.find((i) => i.id === 4);
  assert.deepEqual(checkAnswer(item, good(item, { evidence: 'Deep burn mark, 10 cm wide', reason: 'A 10 cm burn isn’t everyday use.' })), []);
});

test('checks catch a made-up quote, a made-up number, money talk and a missing label', async () => {
  const item = (await filledIn()).items.find((i) => i.id === 4);
  assert.match(checkAnswer(item, good(item, { evidence: 'cigarette burn' }))[0], /isn’t in the move-out note/);
  assert.match(checkAnswer(item, good(item, { reason: 'A 15 cm burn.' }))[0], /number 15/);
  assert.match(checkAnswer(item, good(item, { reason: 'The tenant should pay for this burn.' }))[0], /money or the law/);
  assert.match(checkAnswer(item, good(item, { label: 'none' }))[0], /needs one of the three labels/);
});

test('checks catch a scrap of a word used as a quote, and an item number used as a measurement', async () => {
  const item = (await filledIn()).items.find((i) => i.id === 15);
  assert.match(checkAnswer(item, good(item, { label: 'maintenance', evidence: 'a' }))[0], /too short/);
  assert.match(checkAnswer(item, good(item, { label: 'maintenance', evidence: 'ater stai' }))[0], /isn’t in the move-out note/);
  assert.match(checkAnswer(item, good(item, { label: 'maintenance', reason: 'A 15 cm stain.' }))[0], /number 15/);
});

test('the photo check can’t talk about money or the law either', () => {
  const answer = { same_thing: 'yes', difference: 'A dark mark appears.', check_in_person: 'Feel the edge of the mark.' };
  assert.deepEqual(checkPhotoAnswer(answer), []);
  assert.equal(checkPhotoAnswer({ ...answer, check_in_person: 'Ask the tenant to pay.' }).length, 1);
  assert.equal(checkPhotoAnswer({ ...answer, difference: ' ' }).length, 1);
});

test('good answers are kept when the second try can’t reach the AI', async () => {
  const items = (await filledIn()).items.filter((i) => [4, 6].includes(i.id));
  let calls = 0;
  const { results } = await suggestLabels(items, async () => {
    calls += 1;
    if (calls === 2) throw new Error('no connection');
    return { items: [good(items[0]), good(items[1], { evidence: 'words nobody wrote' })] };
  });
  assert.equal(results.get(4).ok, true);
  assert.equal(results.get(6).ok, false);
});

test('a failed answer is sent back once, then left for a person', async () => {
  const items = (await filledIn()).items.filter((i) => [4, 6].includes(i.id));
  let calls = 0;
  const badAI = async ({ content }) => {
    calls += 1;
    return { items: JSON.parse(content).map((f) => {
      const item = items.find((i) => i.id === f.id);
      // Item 4 is fixed on the second try. Item 6 never is.
      return good(item, f.id === 4 && calls === 2 ? {} : { evidence: 'words nobody wrote' });
    }) };
  };
  const { results, caught } = await suggestLabels(items, badAI);
  assert.equal(calls, 2);
  assert.equal(results.get(4).ok, true);
  assert.equal(results.get(6).ok, false);
  assert.equal(results.get(6).label, null);
  assert.equal(caught.length, 3);
});

test('an item the AI leaves out isn’t lost', async () => {
  const items = (await filledIn()).items.filter((i) => [4, 6].includes(i.id));
  const { results } = await suggestLabels(items, async () => ({ items: [good(items[0])] }));
  assert.equal(results.get(4).ok, true);
  assert.equal(results.get(6).ok, false);
});
