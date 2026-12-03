import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAppScans } from '../src/lib/competitors.js';
import { newResult, summarise } from '../src/lib/result.js';
import { buildResultsCsv } from '../src/lib/csv.js';

const home = { apps: [{ name: 'Simple Bundles', category: 'bundle', proof: 'installed' }], extensions: [{ slug: 'store-locator', competitor: false }] };
const page = {
  apps: [{ name: 'Rebuy', category: 'upsell', proof: 'widget' }, { name: 'Simple Bundles', category: 'bundle', proof: 'widget' }],
  extensions: [{ slug: 'acme-quantity-breaks', competitor: true }]
};

test('mergeAppScans keeps the strongest proof, counts pages, names unknown apps, lists other apps', () => {
  const { competitors, otherApps } = mergeAppScans([home, page, null]);
  assert.deepEqual(competitors.map((c) => `${c.name}:${c.proof}:${c.pages}`),
    ['Rebuy:widget:1', 'Simple Bundles:widget:2', 'Acme Quantity Breaks:name_match:1']);
  assert.deepEqual(otherApps, ['store-locator']);
  assert.deepEqual(mergeAppScans([]), { competitors: [], otherApps: [] });
});

test('summarise puts competitors on the result, and the CSV carries them', () => {
  const r = newResult('a.com');
  r.appScans.push(home, page);
  r.evidence.push({ url: 'u', anchorTitle: 'Whey', appsOnPage: [], offers: [] });
  summarise(r);
  assert.equal(r.competitors.length, 3);
  const csv = buildResultsCsv([r]).split('\r\n');
  const row = csv[1];
  assert.ok(row.includes('Rebuy|Simple Bundles|Acme Quantity Breaks'));
  assert.ok(row.includes('Rebuy:widget|Simple Bundles:widget|Acme Quantity Breaks:name_match'));
  assert.ok(row.includes('store-locator'));
  assert.ok(csv[0].includes('app_detected,competitor_apps,competitor_proof,other_apps_seen,pages_checked'));
});

test('a store with no apps gets empty competitor columns', () => {
  const r = newResult('b.com'); summarise(r);
  assert.deepEqual([r.competitors, r.otherApps], [[], []]);
});
