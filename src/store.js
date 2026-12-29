// Keeps the inspection in a file on this computer, so a restart doesn't lose it.
import fs from 'node:fs';
import path from 'node:path';

const DIR = process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data');
const FILE = path.join(DIR, 'inspection.json');
const PHOTOS = path.join(DIR, 'photos');
fs.mkdirSync(PHOTOS, { recursive: true });

let inspection = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : null;

export const get = () => inspection;
export const item = (id) => inspection?.items.find((i) => i.id === Number(id));

// Each save gets a higher number, so a screen can tell an old reply from a new one.
export function save() {
  inspection.version = (inspection.version ?? 0) + 1;
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(inspection, null, 2));
  fs.renameSync(`${FILE}.tmp`, FILE);
}

export function replace(next) {
  inspection = { ...next, version: inspection?.version ?? 0 };
  fs.rmSync(PHOTOS, { recursive: true, force: true });
  fs.mkdirSync(PHOTOS, { recursive: true });
  save();
}

export const photoPath = (name) => path.join(PHOTOS, path.basename(name));

export function savePhoto(target, when, jpeg) {
  removePhoto(target, when);
  const name = `${target.id}-${when}-${Date.now()}.jpg`;
  fs.writeFileSync(photoPath(name), jpeg);
  target.photos[when] = name;
}

export function removePhoto(target, when) {
  if (target.photos[when]) fs.rmSync(photoPath(target.photos[when]), { force: true });
  delete target.photos[when];
  delete target.photoCheck;
}

// The AI someone picked in the app. Kept apart from the inspection, so loading a new
// file doesn't change it.
const SETTINGS = path.join(DIR, 'settings.json');
export const settings = fs.existsSync(SETTINGS) ? JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) : {};
export function saveSettings(changes) {
  Object.assign(settings, changes);
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2));
}

export const readPhoto = (name) => fs.readFileSync(photoPath(name));
