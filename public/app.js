// The four screens. Each one is a function that draws itself from `data`,
// which always comes from the server.

let setup; let data; let step = 'load'; let room; let busy = false; let lastRun = null;
let reasons = {}; // reasons being typed on the What changed screen
let drafts = {}; // notes typed before a rating was chosen
let cards = []; // the walk-through cards on screen
const NAMES = { load: 'Move-in', walk: 'Walk-through', changes: 'What changed', report: 'Report' };

// ---------- Small helpers ----------

// Makes an element. Text is always added as text, so a note can't inject code.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

function say(text, bad = false) {
  document.querySelector('#message').replaceChildren(...(text ? [h('p', { class: bad ? 'bad' : '' }, text)] : []));
  if (bad) window.scrollTo({ top: 0 });
}

async function call(method, url, body, type = 'application/json') {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? {} : { 'content-type': type },
      body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
    });
  } catch { throw new Error('Can’t reach the app. Check that it’s still running, then try again.'); }
  const reply = await res.json().catch(() => ({ error: 'Something went wrong. Try again.' }));
  if (!res.ok) throw Object.assign(new Error(reply.error), { status: res.status });
  return reply;
}

// Keeps the newest record. A slow reply can arrive after a newer one, so it's ignored.
function take(next) { if (!data || next.version >= data.version) data = next; }

// Runs something that may fail, and shows the problem if it does.
async function attempt(work) {
  try { say(''); await work(); } catch (e) { say(e.message, true); }
}

const chip = (n) => h('span', { class: `r r${n ?? 0}` }, n ? String(n) : '?');
const words = (n) => (n ? `${n}, ${setup.ratings[n].toLowerCase()}` : 'not rated');
const rooms = () => [...new Set(data.items.map((i) => i.room))];
const itemsIn = (r) => data.items.filter((i) => i.room === r);
const find = (id) => data.items.find((i) => i.id === id);
const aiName = (id) => setup.ais.find((a) => a.id === id)?.name ?? 'the AI';

// ---------- Photos ----------

// Shrinks the photo and saves it again as a JPEG. This also drops hidden
// details such as the location it was taken.
async function toJpeg(file) {
  let picture;
  try { picture = await createImageBitmap(file); } catch { throw new Error('This browser can’t open that photo. Save it as a JPG or PNG and try again.'); }
  const scale = Math.min(1, 1400 / Math.max(picture.width, picture.height));
  const canvas = h('canvas', { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) });
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => { canvas.toBlob(done, 'image/jpeg', 0.85); });
}

function photoBox(item, when, redraw) {
  const which = when === 'moveIn' ? 'move-in' : 'move-out';
  const name = item.photos[when];
  if (name) {
    return h('span', { class: 'photo' },
      h('img', { src: `/photos/${name}`, alt: `${which} photo of ${item.what}` }),
      h('button', { type: 'button', 'aria-label': `Remove the ${which} photo of ${item.what}`, onclick: () => attempt(async () => {
        take(await call('DELETE', `/api/items/${item.id}/photos/${when}`)); redraw();
      }) }, 'Remove'));
  }
  return h('label', { class: 'photo add' }, `Add ${which} photo`,
    h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', 'aria-label': `Add ${which} photo of ${item.what}`, onchange: (e) => attempt(async () => {
      if (!e.target.files[0]) return;
      const jpeg = await toJpeg(e.target.files[0]);
      take(await call('PUT', `/api/items/${item.id}/photos/${when}`, jpeg, 'image/jpeg')); redraw();
    }) }));
}

// ---------- Step 1: the move-in record ----------

async function loadFile(file) {
  if (!file) return;
  if (data && !window.confirm('Loading a file starts a new inspection and clears this one. Continue?')) return;
  await attempt(async () => {
    data = await call('POST', '/api/load', await file.arrayBuffer(), 'application/octet-stream');
    room = undefined; lastRun = null; reasons = {}; drafts = {}; draw();
    say(`Loaded ${data.items.length} items in ${rooms().length} rooms.`);
  });
}
const filePicker = (text, style) => h('label', {}, h('input', { type: 'file', accept: '.xlsx', onchange: (e) => loadFile(e.target.files[0]) }), h('span', { class: `btn ${style}` }, text));

function drawLoad() {
  if (!data) {
    const box = h('div', { class: 'drop' }, h('h1', {}, 'Load the move-in record'),
      h('p', {}, 'Choose the Excel file for the apartment. The app reads its Move-in tab and sorts the items by room.'), filePicker('Choose the Excel file', 'main'));
    box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('over'); });
    box.addEventListener('dragleave', () => box.classList.remove('over'));
    box.addEventListener('drop', (e) => { e.preventDefault(); box.classList.remove('over'); loadFile(e.dataTransfer.files[0]); });
    return [box];
  }
  const row = (item) => {
    const el = h('div', { class: 'row' });
    const fill = () => {
      const now = find(item.id);
      el.replaceChildren(chip(now.moveIn?.rating),
        h('div', {}, h('strong', {}, now.what),
          h('p', { class: 'soft' }, now.moveIn ? (now.moveIn.rating ? setup.ratings[now.moveIn.rating] : 'No rating, so it can’t be compared') : 'Added at move-out'),
          now.age && h('p', { class: 'soft' }, `Age: ${now.age}`), now.moveIn?.note && h('p', {}, now.moveIn.note)),
        photoBox(now, 'moveIn', fill));
    };
    fill();
    return el;
  };
  return [
    h('div', { class: 'intro' },
      h('div', {}, h('h1', {}, 'Move-in record'), h('p', {}, `${data.items.length} items, inspected at move-in on ${data.movedIn || 'an unknown date'}. Add move-in photos here if you have them.`)),
      h('div', { class: 'actions' }, filePicker('Load a different file', ''), h('button', { class: 'btn main', onclick: () => go('walk') }, 'Start the walk-through'))),
    data.warnings.length > 0 && h('div', { class: 'panel' }, h('h3', {}, 'Check these in the file'), h('ul', {}, data.warnings.map((w) => h('li', {}, w)))),
    h('div', { class: 'rooms' }, rooms().map((r) => h('section', { class: 'room' }, h('h2', {}, r), itemsIn(r).map(row)))),
  ];
}

// ---------- Step 2: the walk-through ----------

// Waits until every card on screen is saved. False if one couldn't be, so nothing typed is lost.
async function allSaved() {
  return (await Promise.all(cards.map((finish) => finish()))).every(Boolean);
}
async function openRoom(next) {
  if (!(await allSaved())) return;
  room = next; draw(); window.scrollTo({ top: 0 });
}

function drawWalk() {
  if (!rooms().includes(room)) room = rooms().find((r) => itemsIn(r).some((i) => !i.moveOut)) ?? rooms()[0];
  const tabs = h('div', { class: 'roomtabs' });
  const fillTabs = () => tabs.replaceChildren(...rooms().map((r) => h('button', { 'aria-current': r === room ? 'true' : null, onclick: () => openRoom(r) },
    r, h('span', {}, `${itemsIn(r).filter((i) => i.moveOut).length} of ${itemsIn(r).length} done`))));
  fillTabs();
  requestAnimationFrame(() => { const now = tabs.querySelector('[aria-current]'); if (now) tabs.scrollLeft = now.offsetLeft - tabs.offsetLeft - 8; });
  const next = rooms()[rooms().indexOf(room) + 1];
  const nameBox = h('input', { type: 'text', id: 'newitem', maxlength: 80 });
  return [h('div', { class: 'walk' },
    setup.phone && window.innerWidth > 780 && h('p', { class: 'phoneaddr' }, 'On your phone, on the same Wi-Fi, open ', h('strong', {}, setup.phone)),
    tabs, h('h1', { style: 'margin-bottom:12px' }, room), itemsIn(room).map((i) => walkCard(i, fillTabs)),
    h('details', { class: 'card' }, h('summary', {}, `Add an item to ${room}`),
      h('label', { class: 'field', for: 'newitem' }, 'What to check'), nameBox,
      h('button', { class: 'btn', style: 'margin-top:10px', onclick: () => attempt(async () => { if (!(await allSaved())) return; take(await call('POST', '/api/items', { room, what: nameBox.value })); draw(); }) }, 'Add item')),
    h('button', { class: 'btn main', style: 'width:100%;justify-content:center', onclick: () => (next ? openRoom(next) : go('changes')) }, next ? `Next room: ${next}` : 'See what changed'))];
}

function walkCard(item, fillTabs) {
  const { id } = item;
  const card = h('section', { class: 'card' });
  const scale = h('div', { class: 'scale', role: 'group', 'aria-label': `Move-out rating for ${item.what}` });
  const skip = h('button', { type: 'button', class: 'link' }, 'Couldn’t check it');
  const status = h('span', { class: 'soft', role: 'status' });
  const note = h('textarea', { id: `note${id}`, maxlength: 500 });
  const hint = h('p', { class: 'hint' });
  const photo = h('div', {});
  // The rating on screen: a number, null for "couldn't check it", or undefined if none is chosen yet.
  let rating = item.moveOut?.rating;
  let saved = item.moveOut; // what the server has
  let saving = null; // the save that's on its way, if any
  let timer;
  note.value = item.moveOut?.note ?? drafts[id] ?? '';

  const typed = () => note.value.trim();
  const isSaved = () => Boolean(saved) && saved.rating === rating && saved.note === typed();

  // One save at a time for each item. If the person taps or types while a save is on
  // its way, it saves again. "Saved" only shows once the server has what's on screen.
  function save() {
    clearTimeout(timer);
    saving ??= (async () => {
      status.textContent = 'Saving';
      try {
        while (!isSaved()) {
          const sent = { rating, note: typed() };
          take(await call('PUT', `/api/items/${id}/move-out`, sent));
          saved = sent;
        }
        delete drafts[id];
        status.textContent = 'Saved'; say(''); show(); fillTabs();
        return true;
      } catch (e) {
        status.textContent = 'Not saved'; say(e.message, true);
        return false;
      } finally { saving = null; }
    })();
    return saving;
  }
  function choose(n) { rating = n; show(); save(); }

  function show() {
    card.classList.toggle('done', Boolean(saved));
    scale.replaceChildren(...[5, 4, 3, 2, 1].map((n) => h('button', { type: 'button', 'aria-pressed': String(rating === n), class: rating === n ? `r${n}` : '', onclick: () => choose(n) }, h('b', {}, String(n)), setup.ratings[n])));
    skip.setAttribute('aria-pressed', String(rating === null));
    showHint();
  }
  function showHint() {
    const gotWorse = rating && item.moveIn?.rating && rating < item.moveIn.rating;
    if (rating === undefined && typed()) hint.textContent = 'Choose a rating to save this note.';
    else hint.textContent = gotWorse && !typed() ? 'It got worse. Add a note so the AI has something to go on.' : '';
  }
  const showPhoto = () => photo.replaceChildren(photoBox(find(id), 'moveOut', showPhoto));

  skip.addEventListener('click', () => choose(null));
  note.addEventListener('input', () => {
    showHint();
    if (rating === undefined) { drafts[id] = note.value; return; }
    status.textContent = 'Not saved yet';
    clearTimeout(timer); timer = setTimeout(save, 700); // shortly after typing stops
  });
  note.addEventListener('blur', () => { if (rating !== undefined && !isSaved()) save(); });
  cards.push(async () => rating === undefined || isSaved() || save());

  card.append(h('h3', {}, item.what),
    h('p', { class: 'was' }, item.moveIn ? `At move-in: ${words(item.moveIn.rating)}.${item.moveIn.note ? ` ${item.moveIn.note}.` : ''}` : 'Not in the move-in record.'),
    scale, h('div', { class: 'under' }, skip, status),
    h('label', { class: 'field', for: `note${id}` }, 'Note'), note, hint, h('div', { class: 'cardfoot' }, photo));
  show(); showPhoto();
  return card;
}

// ---------- Step 3: what changed ----------

// The drawing of how far a rating fell or rose, on a five-line ladder.
function fall(before, after) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 96 84'); svg.setAttribute('width', '96'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Move-in ${words(before)}. Move-out ${words(after)}.`);
  const y = (n) => 12 + (5 - n) * 15;
  const add = (tag, props, text) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) el.setAttribute(k, v); if (text) el.textContent = text; svg.append(el); };
  for (let n = 1; n <= 5; n += 1) add('line', { x1: 4, x2: 92, y1: y(n), y2: y(n), stroke: '#c9d5da', 'stroke-width': 1 });
  if (before && after) add('line', { x1: 18, y1: y(before), x2: 78, y2: y(after), stroke: '#17272f', 'stroke-width': 3 });
  for (const [x, n] of [[18, before], [78, after]]) {
    add('circle', { cx: x, cy: y(n ?? 3), r: 12, fill: n ? `var(--r${n})` : '#66757d' });
    add('text', { x, y: y(n ?? 3) + 5.5, fill: '#fff', 'text-anchor': 'middle', 'font-size': 16, 'font-weight': 600 }, n ? String(n) : '?');
  }
  return svg;
}

// Shows a note with the words the AI relied on highlighted.
function noteWith(note, quote) {
  const plain = (s) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
  const at = quote ? plain(note).indexOf(plain(quote)) : -1;
  return at === -1 ? [note] : [note.slice(0, at), h('mark', {}, note.slice(at, at + quote.length)), note.slice(at + quote.length)];
}

async function chooseAI(id) {
  await attempt(async () => {
    const next = await call('PUT', '/api/ai', { id });
    setup = next.setup; if (next.inspection) take(next.inspection);
  });
  draw();
}

async function askForLabels() {
  busy = true; draw();
  await attempt(async () => {
    lastRun = await call('POST', '/api/suggest');
    take(lastRun.inspection);
  });
  busy = false; draw();
}

// Sends the label with the rating and note the person was looking at. If those have
// changed on another screen, the app shows the latest and asks again.
async function decide(item, label, reason) {
  try {
    take(await call('PUT', `/api/items/${item.id}/decision`, { label, reason, seen: item.moveOut }));
    delete reasons[item.id]; say(''); draw();
  } catch (e) {
    if (e.status === 409) { delete reasons[item.id]; data = await call('GET', '/api/inspection').catch(() => data); draw(); }
    say(e.message, true);
  }
}

function callBox(item) {
  const s = item.suggestion;
  if (item.decision) {
    const { label, reason, agreed } = item.decision;
    return h('div', { class: 'call' },
      h('div', { class: `chosen ${label ?? 'none'}` }, label ? setup.labels[label].name : 'Nothing new'),
      h('p', {}, agreed ? `You agreed with ${aiName(s?.by)}.` : s?.ok ? `You changed this. ${aiName(s.by)} suggested ${s.label ? setup.labels[s.label].name.toLowerCase() : 'nothing new'}.` : 'You chose this.'),
      reason && h('p', {}, reason),
      h('button', { class: 'link', onclick: () => attempt(async () => { take(await call('DELETE', `/api/items/${item.id}/decision`)); draw(); }) }, 'Change'));
  }
  // Remember a half-typed reason when the screen redraws, but only for the note it was about.
  const typed = reasons[item.id]?.about === item.moveOut.note ? reasons[item.id].text : '';
  const why = h('input', { type: 'text', id: `why${item.id}`, maxlength: 300, value: typed, oninput: (e) => { reasons[item.id] = { about: item.moveOut.note, text: e.target.value }; } });
  const choices = Object.entries(setup.labels).map(([key, l]) => h('button', { class: `choice ${key} ${s?.label === key ? 'suggested' : ''}`, title: l.rule, onclick: () => decide(item, key, why.value) },
    l.name, s?.label === key && h('small', {}, `${aiName(s.by)} suggests this`)));
  if (item.change.status === 'same') {
    const agrees = s?.ok && s.label === null;
    choices.push(h('button', { class: `choice ${agrees ? 'suggested normal_wear' : ''}`, onclick: () => decide(item, null, why.value) }, 'Nothing new', agrees && h('small', {}, `${aiName(s.by)} suggests this`)));
  }
  return h('div', { class: 'call' },
    s?.ok && h('p', { style: 'margin-top:0' }, s.reason),
    s?.ok && s.otherLabel && h('p', { class: 'flagline' }, `Close call. It could also be ${setup.labels[s.otherLabel].name.toLowerCase()}.`),
    s && !s.ok && h('p', { class: 'warnline', style: 'margin-top:0' }, `${aiName(s.by)}’s answer failed a check, so it isn’t shown. ${s.problems[0]}`),
    !s && h('p', { style: 'margin-top:0' }, item.needsAI ? 'No suggestion yet.' : 'There’s no move-out note, so the AI has nothing to go on. Choose a label yourself.'),
    h('div', { class: 'choices' }, choices),
    h('label', { class: 'field', for: `why${item.id}` }, 'Your reason (optional)'), why);
}

function changeCard(item, withCall) {
  const both = item.photos.moveIn && item.photos.moveOut;
  const check = item.photoCheck;
  const redraw = () => draw();
  return h('article', { class: `change ${withCall ? '' : 'slim'}` },
    h('div', { class: 'fall' }, fall(item.moveIn?.rating, item.moveOut?.rating)),
    h('div', {}, h('h3', {}, item.what), h('p', { class: 'soft' }, item.room),
      item.moveOut?.rating === 1 && h('p', { class: 'warnline' }, 'Unsafe. Fix this first.'),
      item.change.status === 'cannot' && h('p', { class: 'flagline' }, `${item.change.why}, so it can’t be compared.`),
      item.needsDecision && item.change.status === 'same' && h('p', { class: 'flagline' }, !item.suggestion?.ok ? 'Same rating, but there’s a move-out note. Compare the two notes.' : item.suggestion.newProblem ? `Same rating, but ${aiName(item.suggestion.by)} thinks the note describes something new.` : `Same rating, and ${aiName(item.suggestion.by)} thinks nothing is new. Check the two notes yourself.`),
      h('div', { class: 'notes' },
        item.moveIn?.note && h('p', {}, h('span', {}, 'Move-in: '), item.moveIn.note),
        item.moveOut?.note && h('p', {}, h('span', {}, 'Move-out: '), noteWith(item.moveOut.note, item.suggestion?.evidence)),
        item.age && withCall && h('p', {}, h('span', {}, 'Age at move-in: '), item.age)),
      (withCall || item.photos.moveIn || item.photos.moveOut) && h('div', { class: 'pair' }, photoBox(item, 'moveIn', redraw), photoBox(item, 'moveOut', redraw),
        both && !check && setup.ai && h('button', { class: 'link', onclick: (e) => { e.target.disabled = true; e.target.textContent = 'Comparing photos'; attempt(async () => { take(await call('POST', `/api/items/${item.id}/compare-photos`)); }).then(draw); } }, `Ask ${aiName(setup.ai)} to compare the photos`)),
      check && h('div', { class: 'photocheck' }, h('p', {}, h('strong', {}, `Photo check by ${aiName(check.by)}. `), check.same_thing === 'yes' ? '' : 'These may not show the same thing. ', check.difference), h('p', {}, `Check in person: ${check.check_in_person}`))),
    withCall && callBox(item));
}

function drawChanges() {
  const by = (s) => data.items.filter((i) => i.change.status === s);
  const flagged = by('same').filter((i) => i.needsAI);
  const same = by('same').filter((i) => !i.needsAI);
  const waiting = data.items.filter((i) => i.waitsForAI).length;
  const s = data.summary;
  const group = (title, items, withCall) => items.length > 0 && [h('h2', { class: 'group' }, title), items.map((i) => changeCard(i, withCall))];
  return [
    h('div', { class: 'intro' },
      h('div', {}, h('h1', {}, 'What changed'), h('p', {}, 'The ratings decide what changed. The AI reads the notes and suggests a label. You make the final call.')),
      h('div', { class: 'actions' },
        waiting > 0 && h('button', { class: 'btn main', disabled: busy || !setup.ai, onclick: askForLabels }, busy ? `${aiName(setup.ai)} is reading ${waiting} notes…` : `Suggest labels for ${waiting} item${waiting === 1 ? '' : 's'}`),
        s.undecided === 0 && s.todo === 0 && h('button', { class: 'btn main', onclick: () => go('report') }, 'See the report'))),
    setup.ai ? h('div', { class: 'aipick' }, h('label', { for: 'ai' }, 'AI for suggestions'),
      h('select', { id: 'ai', disabled: busy, onchange: (e) => chooseAI(e.target.value) }, setup.ais.map((a) => h('option', { value: a.id, selected: a.id === setup.ai, disabled: !a.connected }, a.connected ? a.name : `${a.name} (no key added)`))),
      h('span', { class: 'soft' }, `Model: ${setup.ais.find((a) => a.id === setup.ai).model}`))
      : h('p', { class: 'phoneaddr' }, 'No AI is connected. Add a key for Claude, Gemini, ChatGPT or Groq to the .env file and restart the app. You can still choose labels yourself.'),
    h('div', { class: 'tally' }, [[s.worse, 'got worse'], [s.better, 'got better'], [s.same, 'same rating'], [s.cannot, 'can’t be compared'], [s.todo, 'not inspected yet']].map(([n, t]) => h('span', {}, h('b', {}, String(n)), t)),
      h('span', {}, h('b', {}, String(s.undecided)), 'waiting for you')),
    lastRun && h('div', { class: 'panel', style: 'margin-top:0' }, h('h3', {}, `The app checked ${lastRun.checked} answers from ${aiName(lastRun.ai)}`),
      lastRun.caught.length === 0 ? h('p', {}, 'All of them quoted the note correctly and passed the other checks.')
        : h('ul', {}, lastRun.caught.map((c) => h('li', {}, `${c.what} (${c.room}), try ${c.attempt}: ${c.problems.join(' ')}`)))),
    group('Same rating, with a move-out note to check', flagged, true), group('Got worse', by('worse'), true), group('Can’t be compared', by('cannot'), false),
    group('Got better', by('better'), false), group('Same on both dates', same, false),
  ];
}

// ---------- Step 4: the report ----------

function drawReport() {
  const s = data.summary;
  const left = [s.todo > 0 && `${s.todo} item${s.todo === 1 ? '' : 's'} not inspected yet`, s.undecided > 0 && `${s.undecided} label${s.undecided === 1 ? '' : 's'} for you to choose`].filter(Boolean);
  const bothPhotos = data.items.filter((i) => i.photos.moveIn && i.photos.moveOut).length;
  const results = h('div', {});
  call('GET', '/api/ai-results').then((r) => { if (r) results.replaceChildren(aiResults(Object.values(r.runs))); }).catch(() => {});
  return [
    h('div', { class: 'intro' },
      h('div', {}, h('h1', {}, 'Report'), h('p', {}, left.length ? `This is a draft. Still to do: ${left.join(' and ')}.` : 'Every item is done and a person chose every label.'),
        h('p', { class: bothPhotos < 3 ? 'flagline' : 'soft' }, `${bothPhotos} item${bothPhotos === 1 ? ' has' : 's have'} photos from both dates.${bothPhotos < 3 ? ' Photos make the report easier to trust, so add more if you can.' : ''}`)),
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: '/report', target: '_blank' }, 'Open to print or save as PDF'),
        h('button', { class: 'btn main', disabled: left.length > 0, onclick: () => attempt(async () => { const r = await call('POST', '/api/report'); say(`Saved the finished report to ${r.file}.`); }) }, 'Save the finished report'))),
    h('iframe', { src: '/report', title: 'The report' }), results,
  ];
}

// The scores from "npm run check-ai", one row for each AI that was tested.
function aiResults(runs) {
  const name = (key) => (key === 'none' ? 'Nothing new' : setup.labels[key]?.name ?? key);
  const table = (heads, rows) => h('div', { class: 'scroll' }, h('table', {}, h('tr', {}, heads.map((t) => h('th', {}, t))), rows.map((r) => h('tr', {}, r.map((t) => h('td', {}, String(t)))))));
  const misses = runs.flatMap((r) => r.cases.filter((c) => !c.right).map((c) => [r.name, c.what, c.note, name(c.expected), name(c.got), c.alsoOk ? 'Also accepted' : 'Wrong']));
  return h('section', { class: 'panel' }, h('h2', {}, 'How well does the AI do?'),
    h('p', {}, `Each AI labelled the same ${runs[0].total} test items. This is how often it matched the answer key.`),
    table(['AI', 'Model', 'Matched', 'Second label also accepted', 'Answers caught by the checks', 'Tested'], runs.map((r) => [r.name, r.model, `${r.right} of ${r.total}`, r.alsoOk, r.caught.length, r.date])),
    misses.length > 0 && h('h3', { style: 'margin-top:18px' }, 'Where it didn’t match'),
    misses.length > 0 && table(['AI', 'Item', 'Note', 'Answer key', 'AI said', 'Result'], misses));
}

// ---------- Moving between steps ----------

function draw() {
  document.querySelector('#plate').replaceChildren(...(data ? [h('b', {}, data.unit || '?'), h('span', {}, data.building || 'Apartment', h('br'), `Left ${data.movedOut || 'date not given'}`)] : [h('b', {}, 'Move-out check')]));
  document.querySelector('#steps').replaceChildren(...Object.entries(NAMES).map(([key, name]) => h('button', { 'aria-current': key === step ? 'step' : null, disabled: !data && key !== 'load', onclick: () => go(key) }, name)));
  cards = [];
  const screens = { load: drawLoad, walk: drawWalk, changes: drawChanges, report: drawReport };
  document.querySelector('#screen').replaceChildren(...screens[step]().flat(3).filter(Boolean));
}

async function go(next) {
  if (!(await allSaved())) return;
  step = next; window.location.hash = next;
  // Fetch again, so notes typed on the phone show up on the computer.
  await attempt(async () => { [setup, data] = await Promise.all([call('GET', '/api/setup'), call('GET', '/api/inspection')]); });
  if (!data) step = 'load';
  draw(); window.scrollTo({ top: 0 });
}

setup = await call('GET', '/api/setup');
go(window.location.hash.slice(1) in NAMES ? window.location.hash.slice(1) : 'load');
