// Picks which product pages to visit (SPEC §5.2). Pure functions → easy to unit-test.

const toNum = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

/** Normalise a /products.json item OR a /products/<handle>.js item to one shape. */
export function normaliseProduct(p) {
  const variants = p.variants || [];
  const prices = variants.map((v) => toNum(v.price)).filter((n) => n > 0);
  // /products.js returns prices in cents (integers), /products.json in decimal strings.
  const isCents = variants.length && variants.every((v) => typeof v.price === 'number');
  const price = prices.length ? Math.max(...prices) / (isCents ? 100 : 1) : 0;
  const tags = Array.isArray(p.tags) ? p.tags : String(p.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
  return {
    handle: String(p.handle || '').toLowerCase(),
    title: p.title || '',
    type: p.product_type || p.type || '',
    tags,
    price,
    available: p.available != null ? !!p.available : variants.some((v) => v.available !== false)
  };
}

const rx = (list) => list.map((p) => new RegExp(p, 'i'));

/**
 * level 0  regular, in-stock products (preferred)
 * level 1  + bundle / kit / stack products
 * level 2  + merch and sample-type products
 * level 3  + out-of-stock and $0 products (everything except gift cards / shipping protection)
 */
export function isEligible(prod, filter, level = 0) {
  if (!prod.handle) return false;
  const hay = `${prod.title} ${prod.type}`.toLowerCase();        // title + type only: tags are too noisy
  if (rx(filter.alwaysExclude).some((r) => r.test(hay))) return false;
  if (level < 3 && (!prod.available || !(prod.price > 0))) return false;
  if (level < 2) {
    if (rx(filter.merchOrSample).some((r) => r.test(hay))) return false;
    if (filter.excludeTypes.includes(String(prod.type).trim().toLowerCase())) return false;
  }
  if (level < 1 && rx(filter.bundleText).some((r) => r.test(hay))) return false;
  return true;
}

/**
 * Prefer the store's main products: at the strictest level that has any candidates, look at the
 * first 12 in listing order and keep the highest-priced `max`. Returns { picks, level } (-1 = none at all).
 */
export function pickProductsDetailed(items, rules, max = 3) {
  const all = items.map(normaliseProduct);
  for (let level = 0; level <= 3; level++) {
    const eligible = all.filter((p) => isEligible(p, rules.productFilter, level));
    if (eligible.length) return { level, picks: eligible.slice(0, 12).sort((a, b) => b.price - a.price).slice(0, max) };
  }
  return { level: -1, picks: [] };
}

export const pickProducts = (items, rules, max = 3) => pickProductsDetailed(items, rules, max).picks;

/** Curated bundles in the catalog: in-stock bundle / stack / kit style products. */
export function bundleProducts(items, rules, max = 5) {
  const hint = rules.bundleHints.productText.map((p) => new RegExp(p, 'i'));
  const skip = /gift\s*card|e-?gift|shipping\s+protection|insurance|package\s+protection/i;
  return items.map(normaliseProduct)
    .filter((p) => p.handle && p.available && p.price > 0)
    .filter((p) => { const hay = `${p.title} ${p.type} ${p.tags.join(' ')}`; return !skip.test(hay) && hint.some((r) => r.test(hay)); })
    .slice(0, max);
}