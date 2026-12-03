// Runs the real page-side detector (src/content/page-tools.js) against HTML fixtures in jsdom.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { RULES } from '../src/config/detection-rules.js';

const code = fs.readFileSync(new URL('../src/content/page-tools.js', import.meta.url), 'utf8');
const fixture = (n) => fs.readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), 'utf8');

const catalog = [
  { handle: 'isolyft-whey', title: 'Isolyft Whey Protein', product_type: 'Protein', tags: [] },
  { handle: 'isolyft-whey-choc', title: 'Isolyft Whey Protein Chocolate', product_type: 'Protein', tags: [] },
  { handle: 'isolyft-whey-straw', title: 'Isolyft Whey Protein Strawberry', product_type: 'Protein', tags: [] },
  { handle: 'isolyft-creatine', title: 'Isolyft Creatine', product_type: 'Creatine', tags: [] },
  { handle: 'isolyft-preworkout', title: 'Isolyft Pre-workout', product_type: 'Pre-workout', tags: [] },
  { handle: 'isolyft-bcaa', title: 'Isolyft BCAA', product_type: 'Amino acids', tags: [] }
];
const anchor = { handle: 'isolyft-whey', title: 'Isolyft Whey Protein', type: 'Protein', tags: [] };

function run(name, a = anchor) {
  const dom = new JSDOM(fixture(name), { url: `https://store.test/products/${a.handle}`, runScripts: 'outside-only' });
  dom.window.eval(code);
  const out = dom.window.__sagaPC.detect({ rules: RULES, anchor: a, catalog, opts: { ignoreVisibility: true } });
  return JSON.parse(JSON.stringify(out)); // same as executeScript's serialisation; also avoids cross-realm arrays
}
const strongConfirmed = (d) => d.offers.filter((o) => o.strength === 'strong' && o.confidence === 'confirmed');

test('FBT widget → strong fbt with different products (anchor removed), YMAL alternatives do not count', () => {
  const d = run('fbt');
  const fbt = strongConfirmed(d);
  assert.equal(fbt.length, 1);
  assert.equal(fbt[0].type, 'fbt');
  assert.equal(fbt[0].title, 'Frequently Bought Together');
  assert.deepEqual(fbt[0].products.map((p) => p.handle).sort(), ['isolyft-creatine', 'isolyft-preworkout']);
  const ymal = d.offers.find((o) => o.type.startsWith('ymal'));
  assert.equal(ymal.type, 'ymal_alternatives');
  assert.equal(ymal.strength, 'none');
  // excluded containers never produce offers
  assert.ok(!d.offers.some((o) => o.products.some((p) => ['old-thing', 'footer-thing'].includes(p.handle))));
});

test('renamed Code Black Belt widget ("Pair It With") → pairs_with + app name', () => {
  const d = run('pairs-with', { handle: 'livbody-collagen', title: 'LivBody Collagen', type: '', tags: [] });
  const o = strongConfirmed(d)[0];
  assert.equal(o.type, 'pairs_with');
  assert.equal(o.app, 'Code Black Belt FBT');
  assert.deepEqual(o.products.map((p) => p.handle), ['livbody-greens']);
});

test('quantity breaks (Kaching) → quantity_only, no strong offer; subscribe & save ignored', () => {
  const d = run('quantity');
  assert.equal(strongConfirmed(d).length, 0);
  assert.ok(d.offers.some((o) => o.classification === 'quantity_only'));
  assert.ok(d.offers.every((o) => o.strength !== 'strong'));
});

test('YMAL showing different kinds of product → complementary (secondary, not a strong offer)', () => {
  const d = run('ymal-complementary');
  assert.equal(strongConfirmed(d).length, 0);
  assert.equal(d.offers[0].type, 'ymal');
  assert.equal(d.offers[0].strength, 'secondary');
});

test('page without any widget → no offers', () => {
  assert.equal(run('none').offers.length, 0);
});

test('scanApps: visible Rebuy widget, Simple Bundles script, unknown bundle-like extension; ignores reviews and native features', () => {
  const dom = new JSDOM(fixture('apps'), { url: 'https://store.test/products/x', runScripts: 'outside-only' });
  dom.window.eval(code);
  const r = JSON.parse(JSON.stringify(dom.window.__sagaPC.scanApps(RULES, { ignoreVisibility: true })));
  const by = Object.fromEntries(r.apps.map((a) => [a.name, a]));
  assert.equal(by['Rebuy'].proof, 'widget');
  assert.equal(by['Rebuy'].category, 'upsell');
  assert.equal(by['Simple Bundles'].proof, 'installed');          // script present, no visible widget
  assert.equal(by['Simple Bundles'].category, 'bundle');
  assert.ok(!by['Shopify complementary products'], 'native Shopify features are not competitors');
  const ext = Object.fromEntries(r.extensions.map((e) => [e.slug, e]));
  assert.equal(ext['acme-quantity-breaks'].competitor, true);      // unknown app, name sounds like a volume-discount app
  assert.equal(ext['store-locator-widget'].competitor, false);     // unknown but not bundle-like → "other apps seen"
  assert.ok(!ext['yotpo-reviews'] && !ext['simple-bundle'] && !ext['pushowl-web-push'] && !ext['sezzle-widget'], 'noise apps are ignored; known apps are not repeated');
});

test('YMAL with only merch (socks, tote, slippers) → ymal_alternatives, strength none', () => {
  const d = run('ymal-merch', { handle: 'pre-workout-burn', title: 'Pre-Workout Burn', type: '', tags: [] });
  assert.equal(d.offers.length, 1);
  assert.equal(d.offers[0].type, 'ymal_alternatives');
  assert.equal(d.offers[0].strength, 'none');
  assert.equal(d.offers[0].note, 'only merch shown');
});

test('YMAL with merch plus a non-merch different product (creatine) → ymal secondary confirmed', () => {
  const a = { handle: 'pre-workout-burn', title: 'Pre-Workout Burn', type: '', tags: [] };
  const dom = new JSDOM(fixture('ymal-merch'), { url: `https://store.test/products/${a.handle}`, runScripts: 'outside-only' });
  const link = dom.window.document.createElement('a');
  link.setAttribute('href', '/products/creatine');
  link.textContent = 'Creatine Monohydrate';
  dom.window.document.querySelector('section').appendChild(link);
  dom.window.eval(code);
  const d = JSON.parse(JSON.stringify(dom.window.__sagaPC.detect({ rules: RULES, anchor: a, catalog, opts: { ignoreVisibility: true } })));
  assert.equal(d.offers.length, 1);
  assert.equal(d.offers[0].type, 'ymal');
  assert.equal(d.offers[0].strength, 'secondary');
  assert.equal(d.offers[0].confidence, 'confirmed');
});
