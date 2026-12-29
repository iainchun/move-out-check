// Works out what changed. Plain rules only: no AI in this file.

const clean = (text) => String(text ?? '').trim();

// Returns one of: todo, worse, better, same, cannot.
export function compareItem(item) {
  const before = item.moveIn?.rating ?? null;
  const out = item.moveOut;

  if (!out) return { status: 'todo', why: 'Not inspected at move-out yet' };
  if (!item.moveIn) return { status: 'cannot', why: 'This item isn’t in the move-in record' };
  if (before === null && out.rating === null) return { status: 'cannot', why: 'No rating on either date' };
  if (before === null) return { status: 'cannot', why: 'No move-in rating' };
  if (out.rating === null) return { status: 'cannot', why: 'No move-out rating' };
  if (out.rating < before) return { status: 'worse', why: '' };
  if (out.rating > before) return { status: 'better', why: '' };
  return { status: 'same', why: '' };
}

// Which items does the AI need to read?
// 1. Anything that got worse and has a note to go on.
// 2. Anything with the same rating but a move-out note, because the note might
//    describe something new that the rating missed.
export function needsAI(item) {
  const { status } = compareItem(item);
  return (status === 'worse' || status === 'same') && clean(item.moveOut?.note) !== '';
}

// Does a person still have to decide something about this item?
// A same-rated item with a move-out note waits until the AI or a person has read
// the note. Otherwise a new problem could be missed because the rating is the same.
export function needsDecision(item) {
  if (item.decision) return false;
  if (compareItem(item).status === 'worse') return true;
  return needsAI(item) && (!item.suggestion || item.suggestion.newProblem);
}

// The label that counts is the one a person chose.
export const finalLabel = (item) => item.decision?.label ?? null;

// Things to fix, most urgent first: everything a person labelled maintenance,
// plus anything rated 1 (unsafe) whatever its label.
export function todoList(items) {
  return items
    .filter((i) => i.moveOut && (i.moveOut.rating === 1 || finalLabel(i) === 'maintenance'))
    .sort((a, b) => (a.moveOut.rating ?? 9) - (b.moveOut.rating ?? 9) || a.id - b.id);
}

export function summary(items) {
  const count = { worse: 0, better: 0, same: 0, cannot: 0, todo: 0 };
  for (const item of items) count[compareItem(item).status] += 1;
  return { ...count, total: items.length, undecided: items.filter(needsDecision).length };
}
