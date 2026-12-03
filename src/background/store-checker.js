// The per-store workflow (SPEC §5): homepage → find products → open pages → detect → evidence.
// Block / Control signals are NOT caught here — they bubble up to the run engine.
import { RULES } from '../config/detection-rules.js';
import { pickProductsDetailed, bundleProducts } from '../lib/products.js';
import { randomMs, safeName, sleep, fileStamp } from '../lib/util.js';
import { cropToWidget, saveShot } from '../lib/screenshots.js';
import { newResult, summarise } from '../lib/result.js';
import { BlockSignal, ControlSignal, navigate, inject, call, hasShopifyGlobal, captureTab } from './browser.js';

async function findProducts(ctx, origin) {
  const { tabId, settings } = ctx;
  const catalog = await call(tabId, 'getCatalog');                    // same-origin /products.json
  if (catalog && catalog.length) return { catalog, ...pickProductsDetailed(catalog, RULES, settings.maxProductPages) };

  // fallback: product links on the homepage, /collections/all and the product sitemap
  const handles = (await call(tabId, 'collectLinks')) || [];
  const seen = [];
  for (const h of handles.slice(0, 12)) {
    const info = await call(tabId, 'productInfo', h);
    if (info) seen.push(info);
  }
  return { catalog: seen, ...pickProductsDetailed(seen, RULES, settings.maxProductPages) };
}

export async function checkStore(ctx) {
  const { run, domain, settings: S, tabId, windowId } = ctx;
  const res = newResult(domain);
  let shotN = 0;

  /** Record which competitor apps this page runs. Secondary information, so it never fails the store. */
  const scanApps = async () => {
    try { res.appScans.push(await call(tabId, 'scanApps', RULES)); }
    catch (e) { res.notes.push(`app scan failed: ${e.message}`); }
  };

  /** Load a page (after the pacing delay), run the safety probe, bail out on blocks. */
  const visit = async (url, { delay }) => {
    if (delay) { ctx.step('Waiting before the next page', url); await ctx.wait(randomMs(S.pageDelay)); }
    ctx.checkpoint();
    ctx.step('Loading page', url);
    await navigate(tabId, url);
    await inject(tabId);
    const p = await call(tabId, 'probe', RULES);
    if (p.block) throw new BlockSignal(p.block);
    return p;
  };

  try {
    // 1. reachable Shopify store?
    const home = await visit(`https://${domain}/`, { delay: false });
    if (home.password) { res.status = 'store_closed'; return res; }
    if (home.ageGate) { res.status = 'age_gate'; return res; }
    if (!(home.shopifyDom || (await hasShopifyGlobal(tabId)))) { res.status = 'not_shopify'; return res; }

    await scanApps();                                                  // competitor apps on the homepage

    // 2. find product pages on its own
    ctx.step('Finding product pages', home.url);
        const bundleLinks = (await call(tabId, 'scanBundleLinks', RULES)) || [];   // read while still on the homepage

    const { catalog, picks, level } = await findProducts(ctx, home.origin);

    res.bundles = [
      ...bundleProducts(catalog, RULES).map((p) => ({ source: 'catalog', title: p.title, url: `${home.origin}/products/${p.handle}` })),
      ...bundleLinks.map((l) => ({ source: 'link', title: l.text, url: l.url }))
    ].slice(0, 6);
    if (!picks.length) {
      res.status = 'no_product_pages';
      res.notes.push('no usable product URLs found (products.json, page links and sitemap were all empty)');
      return summarise(res);
    }
    if (level > 0) res.notes.push(['', 'only bundle/kit pages were available, so those were checked', 'only merch/sample-type pages were available, so those were checked', 'only out-of-stock or $0 pages were available, so those were checked'][level]);

    // 3–6. open each page, detect, capture, stop early
    for (const prod of picks) {
      const url = `${home.origin}/products/${prod.handle}`;
      const page = await visit(url, { delay: true });
      res.pagesChecked.push(url);
      if (page.password) { res.status = 'store_closed'; return res; }
      if (page.ageGate) { res.status = 'age_gate'; return res; }
      if (page.status === 404) { res.notes.push(`404: ${prod.handle}`); continue; }

      ctx.step('Scrolling and waiting for widgets', url);
      await call(tabId, 'prepare', { rules: RULES, timeoutMs: S.widgetTimeout * 1000 });
      const after = await call(tabId, 'probe', RULES);                 // blocks can appear after load
      if (after.block) throw new BlockSignal(after.block);
      await scanApps();                                                // competitor apps on this product page

      ctx.step('Detecting offers', url);
      const det = await call(tabId, 'detect', {
        rules: RULES, anchor: { handle: prod.handle, title: prod.title, type: prod.type, tags: prod.tags }, catalog
      });
      let offers = det.offers;
      if (!S.recordYmal) offers = offers.filter((o) => !o.type.startsWith('ymal'));

      // screenshots: only for real offers / complementary ymal, max 3 per page
      if (S.captureScreenshots) {
        const wanted = offers.filter((o) => o.strength !== 'none' && o.classification !== 'quantity_only').slice(0, 3);
        for (const o of wanted) {
          try {
            ctx.step('Capturing screenshot', url);
            const rect = await call(tabId, 'reveal', o.idx);
            if (!rect || rect.w < 2 || rect.h < 2) continue;
            const shot = await captureTab(windowId);
            const name = `${fileStamp(run.createdAt)}_${safeName(domain)}_${++shotN}.png`;
            await saveShot(run.id, name, await cropToWidget(shot, rect));
            o.screenshot = name;
            await sleep(700);                                          // captureVisibleTab is rate-limited
          } catch (e) { res.notes.push(`screenshot failed: ${e.message}`); }
        }
      }

      res.evidence.push({
        url, anchorTitle: prod.title, appsOnPage: det.appsOnPage,
        offers: offers.map(({ idx, ...o }) => o)
      });

      if (S.stopEarly && offers.some((o) => o.strength === 'strong' && o.confidence === 'confirmed')) break;
    }
    return summarise(res);
  } catch (e) {
    if (e instanceof BlockSignal || e instanceof ControlSignal) throw e;
    res.status = 'error';
    res.notes.push(e.message || String(e));
    return summarise(res);
  }
}
