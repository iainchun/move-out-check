// For testing only: types the Move-out tab into a running app, so you don't have to.
// Start the app and load the Excel file first, then run: npm run practice-fill
import fs from 'node:fs';
import path from 'node:path';
import { readMoveOutTab } from '../src/workbook.js';

const app = `http://localhost:${process.env.PORT || 3000}`;
const rows = await readMoveOutTab(fs.readFileSync(path.join(import.meta.dirname, '../samples/project-2-sample-data.xlsx')));
for (const { id, rating, note } of rows) {
  const res = await fetch(`${app}/api/items/${id}/move-out`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rating, note }),
  });
  if (!res.ok) throw new Error((await res.json()).error);
}
console.log(`Filled in ${rows.length} items.`);
