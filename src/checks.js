// Checks every AI answer before anyone sees it. An answer that fails is sent back
// once, then left for a person to label by hand.
import { LABELS } from './rules.js';
import { compareItem } from './compare.js';

// The tool can't decide who pays or give legal advice.
const MONEY_OR_LAW = /\b(pay|pays|paid|payment|cost|costs|charge|charged|charges|bill|billed|deposit|refund|deduct\w*|owe|owes|owed|liable|liability|legal\w*|law|laws|lawful|sue|court|tribunal|responsible for)\b/i;

const plain = (s) => String(s ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

export function factsFor(item) {
  return {
    id: item.id,
    room: item.room,
    what_to_check: item.what,
    age_at_move_in: item.age || 'not given',
    move_in_rating: item.moveIn.rating,
    move_in_note: item.moveIn.note || '',
    move_out_rating: item.moveOut.rating,
    move_out_note: item.moveOut.note || '',
  };
}

// Returns a list of problems. An empty list means the answer passed.
export function checkAnswer(item, answer) {
  const problems = [];
  const { status } = compareItem(item);
  const isLabel = answer.label in LABELS;

  if (status === 'worse' && !isLabel) problems.push('This item got worse, so it needs one of the three labels.');
  if (status === 'same' && answer.new_problem && !isLabel) problems.push('It says there is a new problem but gives no label.');
  if (status === 'same' && !answer.new_problem && isLabel) problems.push('It gives a label but says nothing is new.');

  const quote = plain(answer.evidence);
  const note = plain(item.moveOut.note);
  if (!quote) problems.push('It gives no words from the move-out note.');
  else if (!note.includes(quote)) problems.push(`It quotes “${answer.evidence}”, which isn’t in the move-out note.`);

  const reason = String(answer.reason ?? '').trim();
  if (!reason) problems.push('It gives no reason.');
  if (reason.length > 220) problems.push('The reason is too long.');
  const banned = reason.match(MONEY_OR_LAW);
  if (banned) problems.push(`The reason talks about money or the law (“${banned[0]}”).`);

  // Any number in the reason has to come from the record.
  const known = new Set(JSON.stringify(factsFor(item)).match(/\d+/g) ?? []);
  for (const n of reason.match(/\d+/g) ?? []) {
    if (!known.has(n)) problems.push(`The reason uses the number ${n}, which isn’t in the record.`);
  }
  return problems;
}
