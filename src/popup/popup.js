import { $, send } from '../lib/dom.js';
import { getActiveRunId, getRun } from '../lib/storage.js';

const open = (page, hash = '') => chrome.tabs.create({ url: chrome.runtime.getURL(page) + hash });
$('#new').onclick = () => open('src/report/report.html', '#new');
$('#dash').onclick = (e) => { e.preventDefault(); open('src/report/report.html'); };
$('#opts').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
for (const [id, action] of [['pause', 'pause'], ['resume', 'resume'], ['skip', 'skip'], ['stop', 'stop']]) {
  $('#' + id).onclick = () => send({ type: 'control', action });
}

const LABEL = { running: 'Running', paused: 'Paused', finished: 'Finished', stopped: 'Stopped' };
const TONE = { running: '', paused: 'warn', finished: 'found', stopped: 'bad' };
const BAD = new Set(['blocked', 'captcha', 'age_gate', 'store_closed', 'not_shopify', 'no_product_pages', 'error']);

async function render() {
  const run = await getRun(await getActiveRunId());
  const live = run && (run.state === 'running' || run.state === 'paused');
  $('#idle').hidden = !!run;
  $('#active').hidden = !run;
  const chip = $('#state');
  chip.textContent = run ? LABEL[run.state] : 'Idle';
  chip.className = 'chip ' + (run ? TONE[run.state] : '');
  if (!run) return;

  const done = run.stores.filter((s) => s.done);
  const pct = Math.round((done.length / run.stores.length) * 100);
  $('#fill').style.width = pct + '%';
  $('.bar').setAttribute('aria-valuenow', pct);
  $('#progress').textContent = `${done.length} of ${run.stores.length} stores checked`;

  const results = done.map((s) => s.result).filter(Boolean);
  $('#c-yes').textContent = results.filter((r) => r.stackWorthy === 'YES' || r.offerFound === 'YES').length;
  $('#c-no').textContent = results.filter((r) => r.stackWorthy !== 'YES' && r.offerFound !== 'YES' && r.status === 'done').length;
  $('#c-bad').textContent = results.filter((r) => BAD.has(r.status)).length;

  const cur = run.current;
  $('#current').textContent = run.state === 'running' && cur ? `${cur.domain} — ${cur.step}` : '';
  const reason = $('#reason');
  reason.hidden = run.state !== 'paused' || !run.pauseReason;
  reason.textContent = run.pauseReason || '';

  $('#pause').hidden = run.state !== 'running';
  $('#resume').hidden = run.state !== 'paused';
  $('#skip').disabled = !live;
  $('#stop').disabled = !live;
}

chrome.storage.onChanged.addListener(render);
render();
