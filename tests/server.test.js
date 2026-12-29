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
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
let server;

async function send(method, where, body, type = 'application/json') {
  const res = await fetch(url + where, {
    method, headers: { 'content-type': type },
    body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
  });
  return { status: res.status, body: await res.json() };
}
const page = async () => (await fetch(`${url}/report`)).text();

before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT, DATA_DIR: temp, REPORT_FILE: path.join(temp, 'report.html'), ANTHROPIC_API_KEY: '' },
  });
  await new Promise((ready, fail) => { server.stdout.once('data', ready); server.once('exit', () => fail(new Error('The server didn’t start.'))); });
});
after(() => { server.kill(); fs.rmSync(temp, { recursive: true, force: true }); });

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
  for (const id of worse) await send('PUT', `/api/items/${id}/decision`, { label: id === 7 ? 'maintenance' : 'damage' });
  ({ body } = await send('GET', '/api/inspection'));
  assert.equal(body.summary.undecided, 2);
  await send('PUT', '/api/items/8/decision', { label: null });
  await send('PUT', '/api/items/16/decision', { label: 'damage', reason: 'The chip wasn’t there at move-in.' });
  assert.equal((await send('POST', '/api/report')).status, 200);

  const html = fs.readFileSync(path.join(temp, 'report.html'), 'utf8');
  assert.doesNotMatch(html, /Draft/);
  assert.equal(html.match(/data:image\/jpeg/g).length, 3);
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

test('refuses wrong input', async () => {
  assert.equal((await send('PUT', '/api/items/4/move-out', { rating: 9 })).status, 400);
  assert.equal((await send('PUT', '/api/items/4/decision', { label: 'constructor' })).status, 400);
  assert.equal((await send('PUT', '/api/items/4/decision', { label: null })).status, 400);
  assert.equal((await send('PUT', '/api/items/22/decision', { label: 'damage' })).status, 400);
  assert.equal((await send('PUT', '/api/items/4/photos/moveIn', Buffer.from('text'), 'image/jpeg')).status, 400);
  assert.equal((await send('PUT', '/api/items/999/move-out', { rating: 3 })).status, 404);
});

test('an item added at move-out can’t be compared', async () => {
  const { body } = await send('POST', '/api/items', { room: 'Kitchen', what: 'Mailbox key' });
  const added = body.items.at(-1);
  const { body: next } = await send('PUT', `/api/items/${added.id}/move-out`, { rating: 2, note: 'Bent' });
  assert.equal(next.items.at(-1).change.status, 'cannot');
});
