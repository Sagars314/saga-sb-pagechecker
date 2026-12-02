// Run engine: owns the queue, pacing and all state transitions of a run.
// It is the ONLY writer of run state. Popup/report just read chrome.storage.
//
//   run.state:  running ⇄ paused → finished | stopped
//   store:      { domain, done, result, pendingBlock }
//
// The loop persists after every step, so a service-worker restart or a browser
// restart simply calls resumeOnStartup() and carries on with the next pending store.
import { getSettings, getRun, saveRun, getActiveRunId, setActiveRunId } from '../lib/storage.js';
import { newRunId, randomMs, sleep, fileStamp } from '../lib/util.js';
import { buildResultsCsv } from '../lib/csv.js';
import { newResult } from '../lib/result.js';
import { saveRunCsv } from '../lib/hostfs.js';
import { checkStore } from './store-checker.js';
import { BlockSignal, ControlSignal, ensureWorkTab, closeWorkWindow, notify } from './browser.js';

let active = null;      // in-memory copy of the active run (single source of truth while running)
let looping = false;
let signal = null;      // 'pause' | 'stop' | 'skip' — set by control(), consumed at checkpoints
let keepAlive = null;

const persist = () => (active ? saveRun(active) : Promise.resolve());

async function load() {
  if (!active) active = await getRun(await getActiveRunId());
  return active;
}

function consume() { const s = signal; signal = null; return s; }
function checkpoint() { if (signal) throw new ControlSignal(consume()); }

/** Sleep in short slices so Pause / Stop / Skip react within ~½ s. */
async function wait(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { checkpoint(); await sleep(Math.min(500, end - Date.now())); }
}

// MV3 service workers are suspended when idle; any extension API call resets the timer.
const startKeepAlive = () => { keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000); };
const stopKeepAlive = () => { clearInterval(keepAlive); keepAlive = null; };

// ── public API ──────────────────────────────────────────────────────────────
export async function startRun(domains) {
  const cur = await load();
  if (cur && (cur.state === 'running' || cur.state === 'paused')) throw new Error('A run is already in progress. Stop it first.');
  if (!domains || !domains.length) throw new Error('No domains to check.');
  const now = Date.now();
  active = {
    id: newRunId(now), createdAt: now, state: 'running', pauseReason: '', settings: await getSettings(),
    stores: domains.map((d) => ({ domain: d, done: false, result: null, pendingBlock: null })),
    current: null, windowId: null, tabId: null, finishedAt: null
  };
  await setActiveRunId(active.id);
  await persist();
  loop();
  return active.id;
}

export async function control(action) {
  const run = await load();
  if (!run) return;
  if (action === 'pause' && run.state === 'running') signal = 'pause';
  else if (action === 'resume' && run.state === 'paused') {
    run.state = 'running'; run.pauseReason = '';           // a blocked store is retried from scratch
    for (const s of run.stores) s.pendingBlock = null;
    await persist(); loop();
  } else if (action === 'stop') {
    if (looping) signal = 'stop'; else await finish(run, 'stopped');
  } else if (action === 'skip') {
    if (looping && run.state === 'running') signal = 'skip';
    else if (run.state === 'paused') {                       // skip the store we were paused on
      const st = run.stores.find((s) => !s.done);
      if (st) {
        st.result = st.pendingBlock
          ? { ...newResult(st.domain), status: st.pendingBlock, notes: ['skipped after block'] }
          : { ...newResult(st.domain), status: 'error', notes: ['skipped by user'] };
        st.done = true; st.pendingBlock = null;
      }
      run.state = 'running'; run.pauseReason = '';
      await persist(); loop();
    }
  }
}

export async function resumeOnStartup() {
  const run = await load();
  if (run && run.state === 'running') loop();
}

// ── the loop ────────────────────────────────────────────────────────────────
function makeCtx(run, store) {
  return {
    run, domain: store.domain, settings: run.settings, wait, checkpoint,
    step(step, url = '') { run.current = { domain: store.domain, step, url, at: Date.now() }; persist(); }
  };
}

async function loop() {
  if (looping) return;
  looping = true; startKeepAlive();
  try {
    for (;;) {
      const run = await load();
      if (!run || run.state !== 'running') break;
      const store = run.stores.find((s) => !s.done);
      if (!store) { await finish(run, 'finished'); break; }

      let result = null;
      try {
        checkpoint();
        const { tabId, windowId } = await ensureWorkTab(run);
        run.tabId = tabId; run.windowId = windowId;
        result = await checkStore({ ...makeCtx(run, store), tabId, windowId });
      } catch (e) {
        if (e instanceof BlockSignal) {                       // pause everything, never bypass
          store.pendingBlock = e.kind; run.state = 'paused';
          run.pauseReason = `${e.kind === 'captcha' ? 'Captcha' : 'Block'} on ${store.domain}. Solve it yourself in the PageChecker window and press Resume, or Skip this store.`;
          run.current = null; await persist();
          notify(e.kind === 'captcha' ? 'Captcha detected' : 'Store is blocking requests', `${store.domain} — run paused. Resume or skip from the extension popup.`);
          break;
        }
        if (e instanceof ControlSignal) {
          if (e.action === 'pause') { run.state = 'paused'; run.pauseReason = 'Paused by you.'; run.current = null; await persist(); break; }
          if (e.action === 'stop') { await finish(run, 'stopped'); break; }
          result = { ...newResult(store.domain), status: 'error', notes: ['skipped by user'] };
        } else {
          result = { ...newResult(store.domain), status: 'error', notes: [e.message || String(e)] };
        }
      }

      store.done = true; store.result = result; store.pendingBlock = null; run.current = null;
      saveRunCsv(run);                                          // copy into output/ (fire-and-forget, never blocks the run)
      await persist();

      if (run.stores.some((s) => !s.done)) {                  // pacing between stores
        try { await wait(randomMs(run.settings.storeDelay)); }
        catch (e) {
          if (!(e instanceof ControlSignal)) throw e;
          if (e.action === 'pause') { run.state = 'paused'; run.pauseReason = 'Paused by you.'; await persist(); break; }
          if (e.action === 'stop') { await finish(run, 'stopped'); break; }
          /* skip during the wait → just carry on */
        }
      }
    }
  } finally {
    looping = false; stopKeepAlive();
  }
}

async function finish(run, state) {
  run.state = state; run.current = null; run.finishedAt = Date.now(); run.pauseReason = '';
  await persist();
  await closeWorkWindow(run);
  run.tabId = null; run.windowId = null; await persist();
  const done = run.stores.filter((s) => s.done).length;
  const yes = run.stores.filter((s) => s.result && (s.result.stackWorthy === 'YES' || s.result.offerFound === 'YES')).length;
  await saveRunCsv(run);
  notify(state === 'finished' ? 'Run finished' : 'Run stopped', `${done}/${run.stores.length} stores checked, ${yes} stack-worthy.`);
}