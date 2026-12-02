// Optional local helper (native-host/) that writes files into <project>/output.
// If the helper isn't installed, everything still works: files simply stay inside the extension.
import { buildResultsCsv } from './csv.js';
import { fileStamp } from './util.js';

const HOST = 'com.saga.pagechecker';
let warned = false;

/** Send one message to the helper. Always resolves (never throws): { ok, ... }. */
export function sendToHost(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(HOST, msg, (res) => {
        if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
        resolve(res || { ok: false, error: 'empty reply from the helper' });
      });
    } catch (e) { resolve({ ok: false, error: e.message }); }
  });
}

export async function writeToHost({ name, sub = '', encoding = 'utf8', data }) {
  const res = await sendToHost({ type: 'write', name, sub, encoding, data });
  if (!res.ok && !warned) { warned = true; console.warn('[PageChecker] output helper not available:', res.error); }
  return res;
}

/** Results CSV of every store finished so far → output/pagecheck_results_<stamp>.csv (overwritten each time). */
export async function saveRunCsv(run) {
  const results = run.stores.filter((s) => s.result).map((s) => s.result);
  if (!results.length) return { ok: false, error: 'nothing to save yet' };
  return writeToHost({ name: `pagecheck_results_${fileStamp(run.createdAt)}.csv`, data: '\uFEFF' + buildResultsCsv(results) });
}