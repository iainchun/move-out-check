// Reads the Excel file. Finds columns by their heading, so their order doesn't matter.
import readWorkbook from 'read-excel-file/node';

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

function readTab(sheets, name) {
  const sheet = sheets.find((s) => s.sheet.trim().toLowerCase() === name.toLowerCase());
  if (!sheet) return null;
  const [head, ...rows] = sheet.data;
  const headings = (head ?? []).map((h) => text(h).toLowerCase());
  const column = (start) => headings.findIndex((h) => h.startsWith(start));
  const at = {
    item: column('item'), room: column('room'), what: column('what to check'),
    age: column('age'), rating: column('rating'), note: column('note'),
  };
  for (const needed of ['item', 'room', 'what', 'rating']) {
    if (at[needed] === -1) throw new Error(`The ${name} tab has no “${needed}” column.`);
  }
  return { rows: rows.filter((r) => r.some((c) => text(c) !== '')), at };
}

// A rating must be a whole number from 1 to 5. Anything else is left empty and flagged.
function readRating(value, where, warnings) {
  if (text(value) === '') return null;
  const n = Number(value);
  if (Number.isInteger(n) && n >= 1 && n <= 5) return n;
  warnings.push(`${where}: “${text(value)}” isn’t a rating from 1 to 5, so it was left empty.`);
  return null;
}

export async function readInspection(buffer) {
  let sheets;
  try {
    sheets = await readWorkbook(buffer);
  } catch {
    throw new Error('That file couldn’t be opened. Choose the .xlsx file that came with the brief.');
  }
  const tab = readTab(sheets, 'Move-in');
  if (!tab) throw new Error('This workbook has no Move-in tab.');

  const warnings = [];
  const seen = new Set();
  const items = [];
  for (const row of tab.rows) {
    const id = Number(row[tab.at.item]);
    const what = text(row[tab.at.what]);
    if (!Number.isInteger(id) || seen.has(id)) {
      warnings.push(`“${what || 'A row'}” has a missing or repeated item number, so it was skipped.`);
      continue;
    }
    seen.add(id);
    items.push({
      id,
      room: text(row[tab.at.room]) || 'No room given',
      what,
      age: tab.at.age === -1 ? '' : text(row[tab.at.age]),
      moveIn: {
        rating: readRating(row[tab.at.rating], `Item ${id}, ${what}`, warnings),
        note: tab.at.note === -1 ? '' : text(row[tab.at.note]),
      },
      moveOut: null, photos: {}, suggestion: null, decision: null,
    });
  }
  if (items.length === 0) throw new Error('The Move-in tab has no items in it.');

  // The unit and the dates are written as a sentence on the first tab.
  const intro = sheets.flatMap((s) => (/read first/i.test(s.sheet) ? s.data.flat().map(text) : [])).join(' ');
  const found = (pattern) => intro.match(pattern)?.[1]?.trim() ?? '';
  return {
    unit: found(/apartment (\w+)/i),
    building: found(/apartment \w+ at ([^.]+)\./i),
    movedIn: found(/moved in on (\d{4}-\d{2}-\d{2})/i),
    movedOut: found(/left on (\d{4}-\d{2}-\d{2})/i),
    items, warnings,
  };
}

// Used only by the test scripts. The app itself never reads the Move-out tab.
export async function readMoveOutTab(buffer) {
  const tab = readTab(await readWorkbook(buffer), 'Move-out');
  return tab.rows.map((r) => ({
    id: Number(r[tab.at.item]),
    rating: readRating(r[tab.at.rating], '', []),
    note: text(r[tab.at.note]),
  }));
}
