// Persistence. chrome.storage.local → settings + run state. IndexedDB → screenshot images.
import { DEFAULT_SETTINGS } from '../config/detection-rules.js';

const L = chrome.storage.local;

// ── settings ────────────────────────────────────────────────────────────────
export async function getSettings() {
  const { settings } = await L.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}
export async function saveSettings(s) { await L.set({ settings: { ...DEFAULT_SETTINGS, ...s } }); }

// ── runs ────────────────────────────────────────────────────────────────────
export async function getRunIndex() { return (await L.get('runIndex')).runIndex || []; }
export async function getRun(id) { return id ? (await L.get(`run:${id}`))[`run:${id}`] || null : null; }
export async function getActiveRunId() { return (await L.get('activeRunId')).activeRunId || null; }
export async function setActiveRunId(id) { await L.set({ activeRunId: id }); }

export async function saveRun(run) {
  const index = await getRunIndex();
  if (!index.includes(run.id)) index.unshift(run.id);
  await L.set({ [`run:${run.id}`]: run, runIndex: index });
}

export async function deleteRun(id) {
  const index = (await getRunIndex()).filter((x) => x !== id);
  await L.remove(`run:${id}`);
  await L.set({ runIndex: index });
  if ((await getActiveRunId()) === id) await L.remove('activeRunId');
  await deleteShots(id);
}

// ── screenshots (IndexedDB) ─────────────────────────────────────────────────
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('pagechecker', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('shots', { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const tx = async (mode, fn) => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('shots', mode);
    const out = fn(t.objectStore('shots'));
    t.oncomplete = () => { db.close(); resolve(out?.result); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
};
export const putShot = (runId, name, dataUrl) => tx('readwrite', (s) => s.put({ key: `${runId}/${name}`, runId, name, dataUrl }));
export const getShot = (runId, name) => tx('readonly', (s) => s.get(`${runId}/${name}`)).then((r) => r?.dataUrl || null);
export async function deleteShots(runId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('shots', 'readwrite');
    const s = t.objectStore('shots');
    const req = s.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (c) { if (c.value.runId === runId) c.delete(); c.continue(); }
    };
    t.oncomplete = () => { db.close(); resolve(); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}
