import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseDomain } from '../src/lib/domain.js';
import { parseDomains, buildResultsCsv, RESULT_COLUMNS } from '../src/lib/csv.js';
import { pickProducts } from '../src/lib/products.js';
import { RULES } from '../src/config/detection-rules.js';
import { newResult, summarise } from '../src/lib/result.js';

test('normaliseDomain strips scheme, www, path, trailing slash', () => {
  assert.equal(normaliseDomain('https://www.EvasSupplements.com/'), 'evassupplements.com');
  assert.equal(normaliseDomain('mysupplementstore.com.au/products/x?y=1'), 'mysupplementstore.com.au');
  assert.equal(normaliseDomain('not a domain'), null);
  assert.equal(normaliseDomain(''), null);
});

test('parseDomains: header, dedupe, blanks, invalid', () => {
  const r = parseDomains('domain\nevassupplements.com\n\nhttps://www.evassupplements.com/\nmysupplementstore.com.au\nnope\n');
  assert.deepEqual(r.domains, ['evassupplements.com', 'mysupplementstore.com.au']);
  assert.equal(r.duplicates, 1);
  assert.deepEqual(r.invalid, ['nope']);
  assert.deepEqual(parseDomains('a.com\nb.com').domains, ['a.com', 'b.com']);          // no header
  assert.deepEqual(parseDomains('name,domain\nX,"a.com"').domains, ['a.com']);          // domain column
});

test('pickProducts skips gift cards, bundles, merch, $0, out of stock; max 3', () => {
  const mk = (handle, title, price, extra = {}) => ({ handle, title, product_type: '', tags: [], variants: [{ price, available: true }], ...extra });
  const items = [
    mk('gift-card', 'Gift Card', '25.00'), mk('whey', 'Whey Protein', '59.00'), mk('stack', 'Mass Stack Bundle', '99.00'),
    mk('shaker', 'Shaker Bottle', '9.00'), mk('free', 'Freebie', '0.00'), mk('creatine', 'Creatine', '29.00'),
    mk('oos', 'Sold Out Thing', '40.00', { variants: [{ price: '40.00', available: false }] }),
    mk('pre', 'Pre-workout', '39.00'), mk('bcaa', 'BCAA', '19.00')
  ];
  const picks = pickProducts(items, RULES, 3).map((p) => p.handle);
  assert.deepEqual(picks, ['whey', 'pre', 'creatine']);
});

test('summarise: quantity-only never counts; strong confirmed → YES', () => {
  const r = newResult('a.com');
  r.evidence.push({ url: 'u', anchorTitle: 'Whey', appsOnPage: ['Kaching Bundles'],
    offers: [{ type: 'quantity_only', strength: 'none', classification: 'quantity_only', confidence: 'confirmed', title: 'Bundle & save', products: [], app: 'Kaching Bundles', note: '' }] });
  summarise(r);
  assert.equal(r.offerFound, 'NO'); assert.equal(r.confidence, 'none'); assert.equal(r.appDetected, '');
  assert.match(r.notes.join(), /quantity/);
  assert.doesNotMatch(r.notes.join(), /app seen/);

  const r2 = newResult('b.com');
  r2.evidence.push({ url: 'u', anchorTitle: 'Whey', appsOnPage: [], offers: [
    { type: 'fbt', strength: 'strong', classification: 'offer', confidence: 'confirmed', title: 'Frequently Bought Together', app: null, screenshot: 'b.com_1.png',
      products: [{ handle: 'c', title: 'Creatine', url: 'x' }, { handle: 'p', title: 'Pre-workout', url: 'y' }] }] });
  summarise(r2);
  assert.equal(r2.offerFound, 'YES'); assert.equal(r2.example, 'Whey → Creatine + Pre-workout');
  assert.deepEqual(r2.screenshots, ['b.com_1.png']);
});

test('results CSV has exactly the SPEC §8.2 columns', () => {
  assert.deepEqual(RESULT_COLUMNS, ['domain', 'checked_at', 'status', 'offer_found', 'stack_worthy', 'stack_signals', 'offer_types', 'confidence', 'widget_title',
    'different_products', 'example', 'app_detected', 'competitor_apps', 'competitor_proof', 'other_apps_seen',
    'pages_checked', 'screenshots', 'notes']);
  const csv = buildResultsCsv([newResult('a.com')]);
  assert.equal(csv.split('\r\n')[0], RESULT_COLUMNS.join(','));
  assert.match(csv.split('\r\n')[1], /^a\.com,\d{4}-\d{2}-\d{2} \d{2}:\d{2},done,NO,NO,,,none,,no,/);
});
