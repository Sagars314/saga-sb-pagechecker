// Thin wrappers around chrome.windows / tabs / scripting so the rest of the code reads like prose.
import { sleep } from '../lib/util.js';

/** Thrown when a captcha / block is detected → the engine pauses the whole run. */
export class BlockSignal extends Error {
  constructor(kind) { super(kind); this.kind = kind; }   // 'blocked' | 'captcha'
}
/** Thrown at checkpoints when the user pressed Pause / Stop / Skip. */
export class ControlSignal extends Error {
  constructor(action) { super(action); this.action = action; }
}

/** One dedicated window with one working tab. Re-created if the user closed it. */
export async function ensureWorkTab(run) {
  if (run.tabId) {
    try { const t = await chrome.tabs.get(run.tabId); if (t) return { tabId: t.id, windowId: t.windowId }; } catch { /* gone */ }
  }
  const w = await chrome.windows.create({ url: 'about:blank', focused: false, width: 1366, height: 900, type: 'normal' });
  return { tabId: w.tabs[0].id, windowId: w.id };
}

export async function closeWorkWindow(run) {
  if (run.windowId) { try { await chrome.windows.remove(run.windowId); } catch { /* already closed */ } }
}

/** Load `url` in the tab and wait for it to finish (or time out and carry on with what loaded). */
export function navigate(tabId, url, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err) => {
      if (done) return; done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      err ? reject(err) : resolve();
    };
    const onUpdated = (id, info, tab) => { if (id === tabId && info.status === 'complete' && tab.url && tab.url !== 'about:blank') finish(); };
    const onRemoved = (id) => { if (id === tabId) finish(new Error('working tab was closed')); };
    const timer = setTimeout(() => finish(), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.update(tabId, { url }).catch((e) => finish(e));
  }).then(async () => {
    await sleep(500);                                       // let client-side redirects settle
    const t = await chrome.tabs.get(tabId);
    if ((t.url || '').startsWith('chrome-error://')) throw new Error('site could not be reached');
  });
}

export async function inject(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['src/content/page-tools.js'] });
}

/** Call window.__sagaPC[method](...args) inside the page and return its (awaited) result. */
export async function call(tabId, method, ...args) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (m, a) => {
      try { return { ok: true, value: await window.__sagaPC[m](...a) }; }
      catch (e) { return { ok: false, error: String((e && e.stack) || e).slice(0, 400) }; }
    },
    args: [method, args]
  });
  const out = res && res.result;
  if (!out) throw new Error(`page script "${method}" returned nothing (the page may have navigated mid-check)`);
  if (!out.ok) throw new Error(`page script "${method}" failed: ${out.error}`);
  return out.value;
}

/** window.Shopify only exists in the page's own JS world, so ask the MAIN world. */
export async function hasShopifyGlobal(tabId) {
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: () => !!window.Shopify });
    return !!(res && res.result);
  } catch { return false; }
}

/** Screenshot of the tab's visible area. Falls back to focusing the window once. */
export async function captureTab(windowId) {
  try { return await chrome.tabs.captureVisibleTab(windowId, { format: 'png' }); }
  catch {
    await chrome.windows.update(windowId, { focused: true });
    await sleep(500);
    return chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  }
}

export function notify(title, message) {
  chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, priority: 2 });
}
