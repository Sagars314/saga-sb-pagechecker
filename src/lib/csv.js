import { normaliseDomain } from './domain.js';
import { formatLocal } from './util.js';

/** Minimal RFC-4180-ish parser: quoted fields, escaped quotes, CRLF/LF. */
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQ) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/**
 * Input CSV → { domains, invalid, duplicates }.
 * Uses the column headed "domain" (case-insensitive); with no header it uses column 1.
 */
export function parseDomains(text) {
  const rows = parseCsv(text);
  const out = { domains: [], invalid: [], duplicates: 0 };
  if (!rows.length) return out;
  let col = rows[0].findIndex((h) => String(h).trim().toLowerCase() === 'domain');
  let start = 1;
  if (col === -1) { col = 0; start = normaliseDomain(rows[0][0]) ? 0 : 1; }
  const seen = new Set();
  for (let i = start; i < rows.length; i++) {
    const raw = rows[i][col];
    if (raw == null || String(raw).trim() === '') continue;
    const d = normaliseDomain(raw);
    if (!d) { out.invalid.push(String(raw).trim()); continue; }
    if (seen.has(d)) { out.duplicates++; continue; }
    seen.add(d); out.domains.push(d);
  }
  return out;
}

const q = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const RESULT_COLUMNS = [
  'domain', 'checked_at', 'status', 'offer_found', 'stack_worthy', 'stack_signals', 'offer_types', 'confidence', 'widget_title',
  'different_products', 'example', 'app_detected', 'competitor_apps', 'competitor_proof', 'other_apps_seen',
  'pages_checked', 'screenshots', 'notes'
];

/** One result object (see store-checker.js) → CSV row following SPEC §8.2 exactly. */
export function resultToRow(r) {
  return {
    domain: r.domain,
    checked_at: formatLocal(r.checkedAt),
    status: r.status,
    offer_found: r.offerFound,
    stack_worthy: r.stackWorthy || 'NO',
    stack_signals: (r.stackSignals || []).join('|'),
    offer_types: (r.offerTypes || []).join('|'),
    confidence: r.confidence,
    widget_title: r.widgetTitle || '',
    different_products: r.differentProducts || 'no',
    example: r.example || '',
    app_detected: r.appDetected || '',
    competitor_apps: (r.competitors || []).map((c) => c.name).join('|'),
    competitor_proof: (r.competitors || []).map((c) => `${c.name}:${c.proof}`).join('|'),
    other_apps_seen: (r.otherApps || []).join('|'),
    pages_checked: (r.pagesChecked || []).join('|'),
    screenshots: (r.screenshots || []).join('|'),
    notes: (r.notes || []).join('; ')
  };
}

export function buildResultsCsv(results) {
  const lines = [RESULT_COLUMNS.join(',')];
  for (const r of results) {
    const row = resultToRow(r);
    lines.push(RESULT_COLUMNS.map((c) => q(row[c])).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
