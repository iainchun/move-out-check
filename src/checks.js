// Checks every AI answer before anyone sees it. An answer that fails is sent back
// once, then left for a person to label by hand.
import { LABELS } from './rules.js';
import { compareItem } from './compare.js';

// The tool can't decide who pays or give legal advice.
const plain = (s) => String(s ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

// The tool can't decide who pays or give legal advice. A list like this can't catch
// every wording, so the AI is also told not to, and a person reads every reason.
const MONEY_OR_LAW = [
  /\$|\b(pay\w*|paid|costs?|costly|charg(es?|ed|ing)|bill(s|ed|ing)?|invoic\w*|deposits?|refund\w*|reimburs\w*|compensat\w*|expens\w*|fees?|fined|price\w*|money|dollars?|financial\w*|funds?|deduct\w*|withh[eo]ld\w*|ow(es?|ed|ing))\b/,
  /\b(liab\w*|legal\w*|illegal\w*|laws?|lawful\w*|unlawful\w*|lease|evict\w*|breach\w*|sue[ds]?|court|tribunal|negligen\w*|obligat\w*|accountable|responsib\w*|blame\w*|insur\w*|rights)\b/,
  /\b(at fault|(tenant|renter|landlord|owner)'s fault)\b/,
  /\bcover(s|ed|ing)? (the|this|these|any) (repairs?|damage|replacement|loss)\b/,
  /\bfalls? (on|to) the (tenant|renter|landlord|owner)\b/,
  /\b(tenants?|renters?)\b[^.]{0,60}\b(should|must|needs? to|has to|have to|ought to|will)\b/,
];
function moneyOrLaw(text) {
  for (const pattern of MONEY_OR_LAW) {
    const found = plain(text).match(pattern);
    if (found) return found[0];
  }
  return null;
}

// Finds every size and count in a text: "Three slats, 10 cm" gives 3, and 10 with the unit cm.
const NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const UNITS = [/^(mm|millimet(er|re)s?)$/, /^(cm|centimet(er|re)s?)$/, /^(m|met(er|re)s?)$/, /^inch(es)?$/, /^(ft|foot|feet)$/, /^(years?|yrs?)$/, /^months?$/, /^weeks?$/, /^days?$/, /^hours?$/, /^minutes?$/];
function amounts(text) {
  const digits = plain(text)
    .replace(/\btwo (notes|dates|ratings|photos|visits|inspections)\b/g, '')
    .replace(new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'g'), (word) => NUMBER_WORDS[word]);
  return [...digits.matchAll(/(\d+(?:\.\d+)?)[\s-]*([a-z]*)/g)].map(([, number, word]) => {
    const unit = UNITS.findIndex((u) => u.test(word));
    return { number, unit, text: unit === -1 ? number : `${number} ${word}` };
  });
}

// True if the quote is in the note as whole words, so "ater stai" doesn't count.
function hasWholeWords(note, quote) {
  const at = note.indexOf(quote);
  if (at === -1) return false;
  const letter = /[\p{L}\p{N}]/u;
  const cutsBefore = letter.test(note[at - 1] ?? '') && letter.test(quote[0]);
  const cutsAfter = letter.test(note[at + quote.length] ?? '') && letter.test(quote.at(-1));
  return (!cutsBefore && !cutsAfter) || hasWholeWords(note.slice(at + 1), quote);
}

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
  const isLabel = Object.hasOwn(LABELS, answer.label);

  if (status === 'worse' && !isLabel) problems.push('This item got worse, so it needs one of the three labels.');
  if (status === 'same' && answer.new_problem && !isLabel) problems.push('It says there is a new problem but gives no label.');
  if (status === 'same' && !answer.new_problem && isLabel) problems.push('It gives a label but says nothing is new.');

  const quote = plain(answer.evidence);
  const note = plain(item.moveOut.note);
  if (!quote) problems.push('It gives no words from the move-out note.');
  else if (quote.length < 4 && quote !== note) problems.push(`Its quote, “${answer.evidence}”, is too short to show anything.`);
  else if (!hasWholeWords(note, quote)) problems.push(`It quotes “${answer.evidence}”, which isn’t in the move-out note.`);

  const reason = String(answer.reason ?? '').trim();
  if (!reason) problems.push('It gives no reason.');
  if (reason.length > 220) problems.push('The reason is too long.');
  const banned = moneyOrLaw(reason);
  if (banned) problems.push(`The reason talks about money, blame or the law (“${banned}”).`);

  // Any size or count in the reason has to be in the notes or the age, with the same unit.
  // Ratings don't count, or a 10 cm burn rated 2 could be called "2 cm".
  const known = amounts([item.moveIn.note, item.moveOut.note, item.age, item.what].join(' | '));
  for (const a of amounts(reason)) {
    const real = known.some((k) => k.number === a.number && (a.unit === -1 || k.unit === a.unit));
    if (!real) problems.push(`The reason says ${a.text}, which isn’t in the notes or the age.`);
  }
  return problems;
}

// The photo check follows the same rule: no money, blame or law. It must also say something.
export function checkPhotoAnswer(answer) {
  const problems = [];
  const text = `${answer.difference} ${answer.check_in_person}`;
  if (!String(answer.difference ?? '').trim() || !String(answer.check_in_person ?? '').trim()) problems.push('It left something out.');
  if (moneyOrLaw(text)) problems.push('It talks about money, blame or the law.');
  return problems;
}
