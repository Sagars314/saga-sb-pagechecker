import { $, h, send } from '../lib/dom.js';
import { parseDomains, buildResultsCsv } from '../lib/csv.js';
import { getRunIndex, getRun, getActiveRunId, deleteRun, getShot } from '../lib/storage.js';
import { formatLocal, fileStamp } from '../lib/util.js';
import { sendToHost, saveRunCsv, writeToHost } from '../lib/hostfs.js';

const BLOCKED = new Set(['blocked', 'captcha', 'age_gate']);
const PROBLEM = new Set(['store_closed', 'not_shopify', 'no_product_pages', 'error']);
const STATUS_TEXT = {
  done: 'Checked', blocked: 'Blocked', captcha: 'Captcha', age_gate: 'Age gate', store_closed: 'Store closed',
  not_shopify: 'Not Shopify', no_product_pages: 'No product pages', error: 'Error'
};
const FILTERS = [['all', 'All'], ['found', 'Stack-worthy'], ['none', 'Not stack-worthy'], ['blocked', 'Blocked or failed']];

let selectedId = null, filter = 'all', pending = [], openDomains = new Set();

// ── routing: #new, #run=<id> ────────────────────────────────────────────────
async function route() {
  const index = await getRunIndex();
  const hash = location.hash.slice(1);
  const wantsNew = hash === 'new';
  const m = hash.match(/^run=(.+)$/);
  selectedId = m && index.includes(m[1]) ? m[1] : (await getActiveRunId()) || index[0] || null;
  await renderRail(index);
  $('#new').hidden = !(wantsNew || (!selectedId));
  $('#blank').hidden = true;
  $('#run').hidden = wantsNew || !selectedId;
  if (!selectedId && !wantsNew) { $('#new').hidden = false; }
  if (selectedId && !wantsNew) await renderRun();
}

async function renderRail(index) {
  const runs = (await Promise.all(index.map(getRun))).filter(Boolean);
  const nav = $('#runs'); nav.replaceChildren();
  for (const r of runs) {
    const done = r.stores.filter((s) => s.done).length;
    nav.append(h('button', {
      class: 'run-link', 'aria-current': String(r.id === selectedId && location.hash !== '#new'),
      onclick: () => { location.hash = 'run=' + r.id; }
    }, formatLocal(r.createdAt), h('small', {}, `${r.state} · ${done}/${r.stores.length} stores`)));
  }
}

// ── new run ─────────────────────────────────────────────────────────────────
function setPending(parsed) {
  pending = parsed.domains;
  const extra = [];
  if (parsed.duplicates) extra.push(`${parsed.duplicates} duplicate${parsed.duplicates > 1 ? 's' : ''} removed`);
  if (parsed.invalid.length) extra.push(`${parsed.invalid.length} not recognised as domains (${parsed.invalid.slice(0, 3).join(', ')}${parsed.invalid.length > 3 ? '…' : ''})`);
  $('#preview').textContent = pending.length ? `${pending.length} domain${pending.length > 1 ? 's' : ''} ready.${extra.length ? ' ' + extra.join('; ') + '.' : ''}` : '';
  $('#domain-list').replaceChildren(...pending.slice(0, 200).map((d) => h('li', { class: 'chip' }, d)));
  $('#start').disabled = !pending.length;
}
$('#file').onchange = async (e) => { const f = e.target.files[0]; if (f) { $('#paste').value = ''; setPending(parseDomains(await f.text())); } };
$('#paste').oninput = (e) => setPending(parseDomains(e.target.value));
$('#start').onclick = async () => {
  const res = await send({ type: 'start', domains: pending });
  const err = $('#start-error');
  err.hidden = !!res.ok; err.textContent = res.error || '';
  if (res.ok) { location.hash = 'run=' + res.runId; }
};
$('#btn-new').onclick = () => { location.hash = 'new'; route(); };
$('#opts').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

// ── run view ────────────────────────────────────────────────────────────────
const rowKind = (s) => {
  if (!s.done) return 'queued';
  const r = s.result;
  if (r.stackWorthy === 'YES' || r.offerFound === 'YES') return 'found';
  if (BLOCKED.has(r.status) || PROBLEM.has(r.status)) return 'blocked';
  return 'none';
};

async function renderRun() {
  const run = await getRun(selectedId);
  if (!run) return;
  const kinds = run.stores.map(rowKind);
  const count = (k) => kinds.filter((x) => x === k).length;

  $('#run-title').textContent = `Run ${formatLocal(run.createdAt)}`;
  const cur = run.current && run.state === 'running' ? ` — now checking ${run.current.domain}: ${run.current.step}` : '';
  $('#run-sub').textContent = `${run.state}${run.pauseReason ? ' — ' + run.pauseReason : ''}${cur}`;

  $('#summary').replaceChildren(
    ...[['Stores checked', run.stores.filter((s) => s.done).length + ' / ' + run.stores.length, ''],
        ['Stack-worthy', count('found'), 'yes'], ['Not stack-worthy', count('none'), ''], ['Blocked or failed', count('blocked'), '']]
      .map(([label, val, cls]) => h('div', { class: cls }, h('b', { class: 'num' }, val), h('span', {}, label))));

  $('#filters').replaceChildren(...FILTERS.map(([key, label]) =>
    h('button', { 'aria-pressed': String(filter === key), onclick: () => { filter = key; renderRun(); } }, label)));

  const tbody = $('#rows'); tbody.replaceChildren();
  let shown = 0;
  for (const [i, s] of run.stores.entries()) {
    const kind = kinds[i];
    if (filter !== 'all' && kind !== filter) continue;
    shown++;
    tbody.append(...storeRows(run, s, kind));
  }
  $('#empty').hidden = shown > 0;
  $('#export').disabled = !run.stores.some((s) => s.result);
}

function storeRows(run, s, kind) {
  const r = s.result;
  const open = openDomains.has(s.domain) && r;
  const toggle = () => { open ? openDomains.delete(s.domain) : openDomains.add(s.domain); renderRun(); };
  const chip = { found: ['Stack-worthy', 'found'], none: ['Not stack-worthy', ''], blocked: [STATUS_TEXT[r?.status] || 'Failed', BLOCKED.has(r?.status) ? 'warn' : 'bad'], queued: [run.current?.domain === s.domain ? 'Checking…' : 'Queued', ''] }[kind];

  const tr = h('tr', { class: 'store', tabindex: r ? '0' : null, 'aria-expanded': r ? String(!!open) : null, onclick: r ? toggle : null,
    onkeydown: r ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } } : null },
    h('td', {}, h('span', { class: 'chip ' + chip[1] }, chip[0])),
    h('td', { class: 'domain' }, s.domain),
    h('td', {}, r && (r.stackSignals || []).length ? h('div', { class: 'types' }, r.stackSignals.map((t) => h('span', { class: 'chip found' }, t))) : null,
      r && r.offerTypes.length ? h('div', { class: 'types' }, r.offerTypes.map((t) => h('span', { class: 'chip' }, t))) : null,
      r && r.widgetTitle ? h('div', {}, r.widgetTitle) : null),
    h('td', { class: 'flow' }, r ? r.example : ''),
    h('td', {}, r && (r.competitors || []).length
      ? h('div', { class: 'types' }, r.competitors.map((c) => h('span', { class: 'chip ' + (c.proof === 'widget' ? 'warn' : ''), title: `${c.category} · ${c.proof}` }, c.name)))
      : (r ? r.appDetected : '')),
    h('td', { class: 'muted' }, r ? (STATUS_TEXT[r.status] || r.status) + (r.notes.length ? ' — ' + r.notes.join('; ') : '') : ''));
  const out = [tr];
  if (open) out.push(h('tr', { class: 'detail' }, h('td', { colspan: '6' }, detail(run, r))));
  return out;
}
function detail(run, r) {
  const bundles = (r.bundles || []).length
    ? h('div', { class: 'page' }, h('h3', {}, 'Curated bundles'),
        h('ul', {}, r.bundles.map((b) => h('li', {}, h('a', { href: b.url, target: '_blank', rel: 'noopener' }, b.title || b.url), ` (${b.source})`))))
    : null;
  const apps = (r.competitors || []).length || (r.otherApps || []).length
    ? h('div', { class: 'page' }, h('h3', {}, 'Apps seen'),
        (r.competitors || []).length ? h('ul', {}, r.competitors.map((c) => h('li', {}, `${c.name} — ${c.category}, ${c.proof === 'widget' ? 'widget visible' : c.proof === 'installed' ? 'installed, nothing visible on the pages checked' : 'matched by name'}`))) : null,
        (r.otherApps || []).length ? h('p', { class: 'muted' }, `Other apps seen: ${r.otherApps.join(', ')}`) : null)
    : null;
  if (!r.evidence.length) return h('div', {}, bundles, apps, h('p', { class: 'muted' }, 'No product pages were analysed for this store.'));
  return h('div', {}, bundles, apps, r.evidence.map((p) => {
    const shots = h('div', { class: 'shots' });
    const wrap = h('div', { class: 'page' },
      h('h3', {}, p.anchorTitle), h('a', { href: p.url, target: '_blank', rel: 'noopener' }, p.url),
      p.offers.length ? p.offers.map((o) => {
        for (const n of [o.screenshot].filter(Boolean)) {
          getShot(run.id, n).then((src) => { if (src) shots.append(h('img', { src, alt: `${o.type} widget`, onclick: () => lightbox(src, n) })); });
        }
        return h('div', { class: 'offer ' + (o.strength === 'strong' ? 'strong' : o.strength === 'secondary' ? 'secondary' : '') },
          h('div', { class: 'row' }, h('span', { class: 'chip ' + (o.strength === 'strong' && o.confidence === 'confirmed' ? 'found' : o.strength === 'secondary' ? 'warn' : '') }, o.type),
            h('span', { class: 'muted' }, `${o.strength === 'secondary' ? 'secondary' : o.strength === 'none' ? 'does not count' : o.confidence}${o.app ? ' · ' + o.app : ''}`)),
          o.title ? h('div', {}, h('b', {}, o.title)) : null,
          o.note ? h('div', { class: 'muted' }, o.note) : null,
          o.products.length ? h('ul', {}, o.products.map((pr) => h('li', {}, h('a', { href: pr.url, target: '_blank', rel: 'noopener' }, pr.title || pr.handle)))) : null);
      }) : h('p', { class: 'muted' }, 'No multi-product widget found on this page.'),
      shots);
    return wrap;
  }));
}

function lightbox(src, name) {
  $('#lightbox-img').src = src;
  const save = $('#lightbox-save'); save.href = src; save.download = name || 'screenshot.png';
  $('#lightbox').showModal();
}

$('#export').onclick = async () => {
  const run = await getRun(selectedId);
  const say = (msg) => { const el = $('#save-status'); if (el) el.textContent = msg; };

  // Preferred: copy results + screenshots into the project's output folder through the helper.
  const ping = await sendToHost({ type: 'ping' });
  if (ping.ok) {
    const csv = await saveRunCsv(run);
    const names = [...new Set(run.stores.flatMap((s) => (s.result && s.result.screenshots) || []))];
    let n = 0;
    for (const name of names) {
      const data = await getShot(run.id, name);
      if (data && (await writeToHost({ name, sub: 'screenshots', encoding: 'base64', data: data.split(',')[1] })).ok) n++;
    }
    say(csv.ok ? `Saved the results CSV${n ? ` and ${n} screenshot${n > 1 ? 's' : ''}` : ''} to ${ping.dir}` : `Could not save: ${csv.error}`);
    return;
  }

  // Fallback (helper not installed): normal browser download with a Save dialog.
  const csvText = '\uFEFF' + buildResultsCsv(run.stores.filter((s) => s.result).map((s) => s.result));
  const url = URL.createObjectURL(new Blob([csvText], { type: 'text/csv' }));
  await chrome.downloads.download({ url, filename: `pagecheck_results_${fileStamp(run.createdAt)}.csv`, conflictAction: 'uniquify', saveAs: true });
};

$('#delete').onclick = async () => {
  if (!confirm('Delete this run, its results and stored screenshots? Files already in Downloads are kept.')) return;
  await deleteRun(selectedId); location.hash = ''; route();
};

sendToHost({ type: 'ping' }).then((r) => {
  const el = $('#save-status');
  if (el) el.textContent = r.ok ? `Results and screenshots are also saved automatically to ${r.dir}` : 'Output helper not connected: files stay inside the extension (see README, “Save to the project folder”).';
});

window.addEventListener('hashchange', route);
chrome.storage.onChanged.addListener(() => route());
route();