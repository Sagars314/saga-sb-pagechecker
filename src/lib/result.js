// Pure result model: the empty result object and the roll-up of per-page evidence into
// the summary fields (offer_found, types, example…). No chrome.* → unit-testable in Node.
import { mergeAppScans } from './competitors.js';

export function newResult(domain) {
  return {
    domain, checkedAt: Date.now(), status: 'done', offerFound: 'NO', offerTypes: [], confidence: 'none',
    stackWorthy: 'NO', stackSignals: [], bundles: [],
    appScans: [], competitors: [], otherApps: [],
    widgetTitle: '', differentProducts: 'no', example: '', appDetected: '',
    pagesChecked: [], screenshots: [], notes: [], evidence: []
  };
}

/** Fold the per-page evidence into the summary fields used by the CSV and the report. */
export function summarise(res) {
  const all = res.evidence.flatMap((p) => p.offers.map((o) => ({ ...o, anchorTitle: p.anchorTitle })));
  const strong = all.filter((o) => o.strength === 'strong' && o.confidence === 'confirmed');
  const likely = all.filter((o) => o.strength === 'strong' && o.confidence === 'likely');
  const secondary = all.filter((o) => o.strength === 'secondary' && o.confidence === 'confirmed');
  const secondaryLikely = all.filter((o) => o.strength === 'secondary' && o.confidence === 'likely');
  const qty = all.filter((o) => o.classification === 'quantity_only');
  const alt = all.filter((o) => o.classification === 'ymal_alternatives');
  const uniq = (a) => Array.from(new Set(a));

  const best = strong[0] || likely[0] || secondary[0] || null;
  res.offerFound = strong.length ? 'YES' : 'NO';
  res.offerTypes = uniq((strong.length ? strong : likely.length ? likely : secondary).map((o) => o.type));
  res.confidence = strong.length ? 'confirmed' : likely.length ? 'likely' : secondary.length ? 'confirmed' : 'none';
  res.widgetTitle = best ? best.title : '';
  res.differentProducts = best && best.products.length ? 'yes' : 'no';
  res.example = best && best.products.length
    ? `${best.anchorTitle} → ${best.products.slice(0, 3).map((p) => p.title || p.handle).join(' + ')}` : '';
  res.appDetected = (best && best.app) || '';          // an app being present proves nothing (SPEC §6.2)
  res.screenshots = uniq(all.map((o) => o.screenshot).filter(Boolean));

  const notes = res.notes;
  if (qty.length && !strong.length) notes.push('only quantity breaks / same-product offers seen');
  if (alt.length) notes.push('ymal shows alternatives (does not count)');
  if (secondary.length && strong.length) notes.push('also shows complementary ymal (secondary)');
  if (likely.length && !strong.length) notes.push('offer text or app seen but products could not be read');
  if (secondary.length && !strong.length) notes.push('related products show different kinds of product (stack signal, not an offer widget)');
  if (secondaryLikely.length && !secondary.length) notes.push('related-products heading seen but products could not be read');
  
  // Stack-worthy: can different products of this store be stacked together? Any one signal is enough.
  const signals = [];
  if (strong.length) signals.push('widget');
  if ((res.bundles || []).length) signals.push('curated_bundle');
  if (secondary.length) signals.push('related_products');
  res.stackSignals = signals;
  res.stackWorthy = signals.length ? 'YES' : 'NO';
  const b0 = (res.bundles || [])[0];
  if (b0 && !strong.length) notes.push(`curated bundle seen: ${b0.title || b0.url} (${b0.url})`);

  const merged = mergeAppScans(res.appScans);                 // competitor apps seen on the pages visited
  res.competitors = merged.competitors;
  res.otherApps = merged.otherApps;

  return res;
}
