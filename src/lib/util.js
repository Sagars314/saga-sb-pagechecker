// Small shared helpers (no chrome.* here so they stay unit-testable in Node).

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Random number of seconds in [min, max] → milliseconds. */
export function randomMs([minS, maxS]) {
  const lo = Math.min(minS, maxS), hi = Math.max(minS, maxS);
  return Math.round((lo + Math.random() * (hi - lo)) * 1000);
}

const pad = (n) => String(n).padStart(2, '0');

/** "2026-11-29 14:05" in local time. */
export function formatLocal(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "2026-11-29_1405" — used in the results CSV file name. */
export function fileStamp(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export function newRunId(ts = Date.now()) {
  return `run-${fileStamp(ts)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function safeName(s) {
  return String(s).replace(/[^a-z0-9._-]+/gi, '_');
}
