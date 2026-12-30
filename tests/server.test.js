// Runs the real server and goes through an inspection the way the screens do,
// without the AI: every label here is chosen by hand.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readMoveOutTab } from '../src/workbook.js';

const root = path.join(import.meta.dirname, '..');
const file = fs.readFileSync(path.join(root, 'samples/project-2-sample-data.xlsx'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'move-out-'));
const PORT = 3987;
const url = `http://localhost:${PORT}`;
// A real 16 by 12 pixel photo, so the report is tested with something a browser can show.
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCCiiiuA7T/2Q==', 'base64');
let server;

async function send(method, where, body, type = 'application/json') {
  const res = await fetch(url + where, {
    method, headers: { 'content-type': type },
    body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
  });
  return { status: res.status, body: await res.json() };
}
const get = async (id) => (await send('GET', '/api/inspection')).body.items.find((i) => i.id === id);
// Chooses a label the way the screen does: it says which rating and note the person was looking at.
const decide = async (id, label, reason) => send('PUT', `/api/items/${id}/decision`, { label, reason, seen: (await get(id)).moveOut });
const page = async () => (await fetch(`${url}/report`)).text();

before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT, DATA_DIR: temp, REPORT_FILE: path.join(temp, 'report.html'), ANTHROPIC_API_KEY: '', GEMINI_API_KEY: 'not-a-real-key', OPENAI_API_KEY: 'not-a-real-key', GROQ_API_KEY: '', AI: '' },
  });
  await new Promise((ready, fail) => { server.stdout.once('data', ready); server.once('exit', () => fail(new Error('The server didn’t start.'))); });
});
after(() => { server.kill(); fs.rmSync(temp, { recursive: true, force: true }); });

test('lets people pick an AI that has a key, and never shows the keys', async () => {
  const { body } = await send('GET', '/api/setup');
  assert.deepEqual(body.ais.map((a) => [a.id, a.connected]), [['claude', false], ['gemini', true], ['chatgpt', true], ['groq', false]]);
  assert.equal(body.ai, 'gemini');
  assert.doesNotMatch(JSON.stringify(body), /not-a-real-key/);
  assert.equal((await send('PUT', '/api/ai', { id: 'claude' })).status, 400);
  assert.equal((await send('PUT', '/api/ai', { id: 'constructor' })).status, 400);
  assert.equal((await send('PUT', '/api/ai', { id: 'chatgpt' })).body.setup.ai, 'chatgpt');
  assert.equal((await send('GET', '/api/setup')).body.ai, 'chatgpt');
});

test('says what to do when nothing is loaded', async () => {
  for (const [method, where] of [['POST', '/api/suggest'], ['POST', '/api/report'], ['GET', '/report']]) {
    const { status, body } = await send(method, where);
    assert.equal(status, 400);
    assert.doesNotMatch(body.error, /null|undefined|Error/);
  }
  const photo = await send('GET', '/photos/none.jpg');
  assert.equal(photo.status, 404);
  assert.doesNotMatch(photo.body.error, new RegExp(temp));
});

test('goes from the Excel file to a finished report', async () => {
  let { body } = await send('POST', '/api/load', file, 'application/octet-stream');
  assert.equal(body.items.length, 26);

  for (const { id, rating, note } of await readMoveOutTab(file)) await send('PUT', `/api/items/${id}/move-out`, { rating, note });
  await send('PUT', '/api/items/4/photos/moveIn', jpeg, 'image/jpeg');
  await send('PUT', '/api/items/4/photos/moveOut', jpeg, 'image/jpeg');
  await send('PUT', '/api/items/6/photos/moveOut', jpeg, 'image/jpeg');

  assert.match(await page(), /Draft/);
  assert.equal((await send('POST', '/api/report')).status, 400);

  // Label only what got worse. The two same-rated items with notes still wait.
  const worse = body.items.map((i) => i.id).filter((id) => ![1, 8, 10, 12, 16, 21, 22, 26].includes(id));
  for (const id of worse) await decide(id, id === 7 ? 'maintenance' : 'damage');
  ({ body } = await send('GET', '/api/inspection'));
  assert.equal(body.summary.undecided, 2);
  assert.equal((await send('POST', '/api/report')).status, 400);
  await decide(8, null);
  await decide(16, 'damage', 'The chip wasn’t there at move-in.');
  assert.equal((await send('POST', '/api/report')).status, 200);

  const html = fs.readFileSync(path.join(temp, 'report.html'), 'utf8');
  assert.doesNotMatch(html, /Draft/);
  const inside = [...html.matchAll(/data:image\/jpeg;base64,([^"]+)/g)].map((m) => Buffer.from(m[1], 'base64'));
  assert.equal(inside.length, 3);
  for (const photo of inside) assert.ok(photo.equals(jpeg)); // the whole photo, unchanged
  assert.match(html, /No move-in photo/);
  assert.match(html, /The chip wasn’t there at move-in/);
  assert.match(html, /18 got a lower rating and 1 kept the same rating but has something new/);
  assert.match(html, /Three dents and a long scratch/);
  assert.match(html, /September 1, 2024/);
});

test('a changed rating clears the old label', async () => {
  const { body } = await send('PUT', '/api/items/4/move-out', { rating: 3, note: 'Burn mark' });
  assert.equal(body.items.find((i) => i.id === 4).decision, null);
});

test('refuses a label based on an old note', async () => {
  const seen = (await get(4)).moveOut;
  await send('PUT', '/api/items/4/move-out', { rating: 4, note: 'Tiny scuff only' }); // changed on the phone
  const late = await send('PUT', '/api/items/4/decision', { label: 'damage', reason: 'Deep burn mark', seen });
  assert.equal(late.status, 409);
  assert.equal((await get(4)).decision, null);
  assert.equal((await send('PUT', '/api/items/4/decision', { label: 'damage' })).status, 409); // didn't say what it saw
  assert.equal((await decide(4, 'normal_wear')).status, 200);
});

test('numbers each change, so a screen can ignore a late reply', async () => {
  const first = (await send('GET', '/api/inspection')).body.version;
  const next = (await send('PUT', '/api/items/4/move-out', { rating: 4, note: 'Scuff' })).body.version;
  assert.ok(next > first);
});

test('refuses wrong input', async () => {
  assert.equal((await send('PUT', '/api/items/4/move-out', { rating: 9 })).status, 400);
  assert.equal((await decide(4, 'constructor')).status, 400);
  assert.equal((await decide(4, null)).status, 400);
  assert.equal((await decide(22, 'damage')).status, 400);
  assert.equal((await send('PUT', '/api/items/4/photos/moveIn', Buffer.from('text'), 'image/jpeg')).status, 400);
  assert.equal((await send('PUT', '/api/items/999/move-out', { rating: 3 })).status, 404);
});

test('an item added at move-out can’t be compared', async () => {
  const { body } = await send('POST', '/api/items', { room: 'Kitchen', what: 'Mailbox key' });
  const added = body.items.at(-1);
  const { body: next } = await send('PUT', `/api/items/${added.id}/move-out`, { rating: 2, note: 'Bent' });
  assert.equal(next.items.at(-1).change.status, 'cannot');
});
