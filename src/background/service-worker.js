// Entry point of the extension's background. Wires UI messages to the run engine
// and resumes an unfinished run when the worker or the browser starts up.
import { startRun, control, resumeOnStartup } from './run-engine.js';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === 'start') return { ok: true, runId: await startRun(msg.domains) };
      if (msg.type === 'control') { await control(msg.action); return { ok: true }; }
      return { ok: false, error: 'unknown message' };
    } catch (e) { return { ok: false, error: e.message }; }
  })().then(sendResponse);
  return true; // async response
});

chrome.runtime.onStartup.addListener(() => resumeOnStartup());
chrome.runtime.onInstalled.addListener(() => resumeOnStartup());
resumeOnStartup(); // service worker woke up mid-run (e.g. after being suspended)
