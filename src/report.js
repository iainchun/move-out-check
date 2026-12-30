// Builds the finished report as one web page, with the photos inside it.
import { RATINGS, LABELS } from './rules.js';
import { compareItem, finalLabel, needsDecision, summary, todoList } from './compare.js';
import { readPhoto } from './store.js';
import { PROVIDERS } from './providers.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const date = (iso) => (iso
  ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
  : 'Date not given');
const rating = (n) => (n ? `<b class="r r${n}">${n}</b> ${RATINGS[n]}` : '<b class="r r0">?</b> Not rated');

function photo(item, when) {
  const name = when === 'moveIn' ? 'Move-in' : 'Move-out';
  if (!item.photos[when]) return `<div class="nophoto">No ${name.toLowerCase()} photo</div>`;
  const src = `data:image/jpeg;base64,${readPhoto(item.photos[when]).toString('base64')}`;
  return `<figure><img src="${src}" alt="${name} photo of ${esc(item.what)}"><figcaption>${name}</figcaption></figure>`;
}
const photos = (item) => (item.photos.moveIn || item.photos.moveOut
  ? `<div class="photos">${photo(item, 'moveIn')}${photo(item, 'moveOut')}</div>` : '');

const seen = (record) => `${rating(record?.rating)}${record?.note ? `<br>${esc(record.note)}` : ''}`;

function side(title, record) {
  return `<div class="side"><h4>${title}</h4><p>${rating(record?.rating)}</p>${record?.note ? `<p class="note">${esc(record.note)}</p>` : ''}</div>`;
}

function labelled(item) {
  const label = finalLabel(item);
  const why = item.decision?.reason;
  return `<article>
    <header><h3>${esc(item.what)}</h3>
    ${label ? `<span class="label ${label}">${LABELS[label].name}</span>` : '<span class="label none">Not labelled yet</span>'}</header>
    ${item.moveOut.rating === 1 ? '<p class="unsafe">Unsafe. Fix this first.</p>' : ''}
    ${compareItem(item).status === 'same' ? `<p class="flag">${label ? 'Same rating on both dates, but the move-out note describes something new.' : 'Same rating on both dates, but there’s a move-out note to compare.'}</p>` : ''}
    <div class="sides">${side('Move-in', item.moveIn)}${side('Move-out', item.moveOut)}</div>
    ${why ? `<p><b>Why:</b> ${esc(why)}</p>` : ''}
    ${photos(item)}
  </article>`;
}

function byRoom(items, draw) {
  const rooms = [...new Set(items.map((i) => i.room))];
  return rooms.map((room) => `<h2 class="room">${esc(room)}</h2>${items.filter((i) => i.room === room).map(draw).join('')}`).join('');
}

const table = (heads, rows) => `<div class="scroll"><table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows
  .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

export function buildReport(inspection) {
  const { items } = inspection;
  const status = (i) => compareItem(i).status;
  const isLabelled = (i) => status(i) === 'worse' || Boolean(finalLabel(i)) || needsDecision(i);
  const worse = items.filter(isLabelled);
  const lower = worse.filter((i) => status(i) === 'worse');
  const extra = worse.filter((i) => status(i) === 'same' && finalLabel(i));
  const cannot = items.filter((i) => status(i) === 'cannot');
  const better = items.filter((i) => status(i) === 'better');
  const same = items.filter((i) => status(i) === 'same' && !isLabelled(i));
  const todo = items.filter((i) => status(i) === 'todo');
  const fix = todoList(items);
  const { undecided } = summary(items);
  // Which AIs suggested labels for the items a person decided on.
  const helpers = [...new Set(items.filter((i) => i.decision && i.suggestion?.ok).map((i) => PROVIDERS[i.suggestion.by]?.name).filter(Boolean))].join(' and ');
  const count = (label) => worse.filter((i) => finalLabel(i) === label).length;
  const draft = undecided + todo.length > 0;
  const place = [inspection.unit && `Apartment ${inspection.unit}`, inspection.building].filter(Boolean).join(', ') || 'Apartment';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Move-out report, ${esc(place)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#e6ecee;color:#17272f;font:16px/1.5 Barlow,"Segoe UI",system-ui,sans-serif}
main{max-width:820px;margin:0 auto;background:#fff;padding:40px clamp(18px,5vw,56px)}
h1{font-size:2rem;line-height:1.15;margin:0 0 4px}h2{font-size:1.3rem;margin:36px 0 10px}h2.room{border-bottom:3px solid #0f4c5c;padding-bottom:4px}
h3{font-size:1.1rem;margin:0}h4{margin:0;font-size:.9rem;font-weight:600;color:#48606b}p{margin:4px 0}
article{padding:16px 0;border-bottom:1px solid #d3dde1;break-inside:avoid}article header{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}
.label{padding:3px 12px;border-radius:4px;color:#fff;font-weight:600;white-space:nowrap}.normal_wear{background:#55656d}.damage{background:#a8321f}.maintenance{background:#1f5fa8}.label.none{background:#fff;color:#7a4b00;border:1px solid #7a4b00}
.r{display:inline-block;width:1.7em;text-align:center;border-radius:4px;color:#fff}.r5{background:#1e7b4f}.r4{background:#4b7a22}.r3{background:#8a6300}.r2{background:#b94a0e}.r1{background:#a31621}.r0{background:#66757d}
.sides{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:8px 0}.note{color:#33474f}
.unsafe{color:#a31621;font-weight:600}.flag{color:#7a4b00;font-weight:600}
.photos{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px}figure{margin:0}img{width:100%;height:230px;object-fit:cover;border-radius:4px;display:block}figcaption{font-size:.9rem;color:#48606b}
.nophoto{border:2px dashed #a9b8be;border-radius:4px;display:grid;place-items:center;min-height:120px;color:#48606b}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px 10px 8px 0;border-bottom:1px solid #d3dde1;vertical-align:top}th{font-weight:600;color:#48606b;font-size:.9rem}
.draft{background:#fff1d6;border-left:5px solid #b87900;padding:10px 14px}.foot{margin-top:36px;font-size:.92rem;color:#48606b}
@media(max-width:520px){img{height:150px}}
@media print{body{background:#fff}main{max-width:none;padding:0}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}h2{break-after:avoid}}
</style></head><body><main>
<h1>Move-out report</h1><p><b>${esc(place)}</b></p>
<p>Move-in: ${date(inspection.movedIn)}<br>Move-out: ${date(inspection.movedOut)}</p>
${draft ? `<p class="draft"><b>Draft.</b> ${undecided} item${undecided === 1 ? ' still needs' : 's still need'} a label and ${todo.length} ${todo.length === 1 ? 'hasn’t' : 'haven’t'} been inspected.</p>` : ''}
<h2>In short</h2>
<p>${items.length} items. ${lower.length} got a lower rating${extra.length ? ` and ${extra.length} kept the same rating but ${extra.length === 1 ? 'has' : 'have'} something new` : ''}. ${better.length} got better, ${same.length} didn’t change and ${cannot.length} can’t be compared.</p>
<p>Labels: ${count('normal_wear')} normal wear, ${count('damage')} damage, ${count('maintenance')} maintenance${undecided ? `, ${undecided} still to choose` : ''}.</p>
${fix.length ? `<h2>Maintenance and safety, most urgent first</h2>${table(['Item', 'Room', 'Move-out rating', 'What was seen'], fix.map((i) => [esc(i.what), esc(i.room), rating(i.moveOut.rating), esc(i.moveOut.note)]))}` : ''}
${worse.length ? `<h2>What got worse</h2>${byRoom(worse, labelled)}` : ''}
${cannot.length ? `<h2>Can’t be compared</h2>${table(['Item', 'Room', 'Why', 'Move-in', 'Move-out'], cannot.map((i) => [esc(i.what), esc(i.room), esc(compareItem(i).why), seen(i.moveIn), seen(i.moveOut)]))}${cannot.map(photos).join('')}` : ''}
${better.length ? `<h2>What got better</h2>${table(['Item', 'Room', 'Move-in', 'Move-out', 'Note'], better.map((i) => [esc(i.what), esc(i.room), rating(i.moveIn.rating), rating(i.moveOut.rating), esc(i.moveOut.note)]))}${better.map(photos).join('')}` : ''}
${same.length ? `<h2>No change</h2>${table(['Item', 'Room', 'Move-in', 'Move-out'], same.map((i) => [esc(i.what), esc(i.room), seen(i.moveIn), seen(i.moveOut)]))}${same.map(photos).join('')}` : ''}
<p class="foot">A person chose every label in this report${helpers ? `, after seeing suggestions from ${helpers}` : ''}. Labels describe condition only. They don’t decide who pays and they aren’t legal advice. The apartment, the tenant and the results are made up. The photos were made with AI and don’t show a real apartment.</p>
</main></body></html>`;
}
