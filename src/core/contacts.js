import * as vfs from './vfs.js';

window.vfs = vfs;

const DIR = '/pier/contacts';
const KEY = {
  profile: 'pier:profile',
  ui: 'pier:ui',
  states: 'pier:contact-states',
};

const decoder = new TextDecoder();

function lsGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function loadProfile() {
  const p = lsGet(KEY.profile, null);
  return p && p.id && p.name ? p : null;
}

export function createProfile(name) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  const profile = { id, name: name.trim() };
  lsSet(KEY.profile, profile);
  return profile;
}

export function loadUi() {
  return lsGet(KEY.ui, { view: 'contacts', activeId: null });
}

export function saveUi(ui) {
  lsSet(KEY.ui, ui);
}

export function loadStates() {
  return lsGet(KEY.states, {});
}

export function recordState(id, state) {
  const all = loadStates();
  all[id] = { state, at: Date.now() };
  lsSet(KEY.states, all);
  return all;
}

export function forgetState(id) {
  const all = loadStates();
  delete all[id];
  lsSet(KEY.states, all);
  return all;
}

async function readJson(path) {
  const res = await vfs.readFile(path);
  if (!res) return null;
  const buf =
    res instanceof ArrayBuffer
      ? res
      : Object.values(res).find((v) => v instanceof ArrayBuffer || ArrayBuffer.isView(v));
  if (!buf) return null;
  return JSON.parse(decoder.decode(buf));
}

const pathFor = (id) => `${DIR}/${id}.json`;

export async function loadContacts(mode = 'manual') {
  await vfs.mkdirp(DIR);
  const names = await vfs.readdir(DIR);
  const out = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const c = await readJson(`${DIR}/${name}`);
      if (!c || !c.id) continue;
      const contactMode = c.mode || 'manual';
      if (contactMode !== mode) continue;
      if (mode === 'manual' && !c.secret) continue;
      out.push(c);
    } catch {}
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
export async function saveContact(contact) {
  await vfs.mkdirp(DIR);
  await vfs.writeFile(pathFor(contact.id), JSON.stringify(contact));
  return contact;
}

export async function touchContact(contact) {
  const next = { ...contact, lastConnectedAt: Date.now() };
  await saveContact(next);
  return next;
}

export async function removeContact(id) {
  await vfs.remove(pathFor(id));
  forgetState(id);
}
