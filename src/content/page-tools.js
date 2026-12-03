// ─────────────────────────────────────────────────────────────────────────────
// page-tools.js — injected into the store's tab by the service worker
// (chrome.scripting.executeScript, files: [...]). Classic script, no imports.
// It exposes ONE global, window.__sagaPC, and the service worker calls its
// methods one at a time. Everything returned must be JSON-serialisable.
//
// Methods: probe · getCatalog · collectLinks · productInfo · prepare · detect · reveal
// All detection data (patterns, app hints, exclusions) arrives as the `rules`
// argument — nothing is hard-coded here (see src/config/detection-rules.js).
// ─────────────────────────────────────────────────────────────────────────────
(() => {
  'use strict';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const compile = (arr) => (arr || []).map((p) => new RegExp(p, 'i'));
  const qsa = (sel, root = document) => { try { return Array.from(root.querySelectorAll(sel)); } catch { return []; } };
  const qs = (sel, root = document) => { try { return root.querySelector(sel); } catch { return null; } };
  const textOf = (el) => (el.innerText != null ? el.innerText : el.textContent) || '';
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'PATH', 'OPTION', 'TEXTAREA', 'INPUT', 'SELECT']);

  function isVisible(el, o) {
    if (o && o.ignoreVisibility) return true;
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) !== 0;
  }

  function handleFromHref(href) {
    const m = String(href || '').match(/\/products\/([^\/?#"'\s]+)/i);
    if (!m) return null;
    try { return decodeURIComponent(m[1]).toLowerCase(); } catch { return m[1].toLowerCase(); }
  }

  const trimProduct = (p) => ({
    handle: String(p.handle || '').toLowerCase(),
    title: p.title || '',
    product_type: p.product_type || p.type || '',
    tags: Array.isArray(p.tags) ? p.tags : String(p.tags || '').split(',').map((t) => t.trim()).filter(Boolean),
    available: p.available,
    variants: (p.variants || []).map((v) => ({ price: v.price, available: v.available }))
  });

  // ── 1. probe: what kind of page is this? ───────────────────────────────────
  function probe(rules, opts = {}) {
    const title = (document.title || '').toLowerCase();
    const bodyText = (document.body ? textOf(document.body) : '').slice(0, 4000).toLowerCase();
    const shortPage = bodyText.length < 1500;
    const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    const status = (nav && nav.responseStatus) || 0;

    const titleHit = compile(rules.block.titlePatterns).some((r) => r.test(title));
    const challengeEl = rules.block.challengeSelectors.some((s) => qs(s));
    const bodyHit = shortPage && compile(rules.block.bodyPatterns).some((r) => r.test(bodyText));
    const captchaFrame = qsa('iframe[src*="hcaptcha"], iframe[src*="recaptcha"]').some((f) => {
      if (f.closest('.grecaptcha-badge')) return false; // invisible-recaptcha badge on normal forms
      const r = f.getBoundingClientRect();
      return r.width >= 250 && r.height >= 60 && shortPage;
    });

    let block = null;
    if (titleHit || challengeEl || bodyHit || captchaFrame || status === 403 || status === 429) {
      const looksCaptcha = /just a moment|verify you are human|captcha|checking your browser/.test(title + ' ' + bodyText) || challengeEl || captchaFrame;
      block = looksCaptcha ? 'captcha' : 'blocked';
    }

    const password = location.pathname.startsWith('/password') || !!qs('form[action$="/password"]') ||
      !!(document.body && document.body.classList.contains('template-password'));

    const ageRes = compile(rules.ageGate.textPatterns);
    let ageGate = rules.ageGate.selectors.some((s) => qsa(s).some((e) => isVisible(e, opts)));
    if (!ageGate) {
      ageGate = qsa(rules.ageGate.overlaySelectors.join(',')).some((e) => isVisible(e, opts) && ageRes.some((r) => r.test(norm(textOf(e)).slice(0, 600))));
    }

    const html = document.documentElement.innerHTML;
    const shopifyDom = html.includes('cdn.shopify.com') || !!qs('meta[name="shopify-digital-wallet"]') || /Shopify\.(shop|theme|routes)/.test(html);

    return { url: location.href, origin: location.origin, title: document.title, status, block, password, ageGate, shopifyDom };
  }

  // ── 2. finding product pages ───────────────────────────────────────────────
  async function getCatalog() {
    try {
      const r = await fetch('/products.json?limit=250', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!r.ok) return null;
      const j = await r.json();
      return Array.isArray(j.products) ? j.products.map(trimProduct) : null;
    } catch { return null; }
  }

  function handlesFromDoc(doc) {
    const set = new Set();
    doc.querySelectorAll('a[href*="/products/"]').forEach((a) => { const h = handleFromHref(a.getAttribute('href')); if (h) set.add(h); });
    return Array.from(set);
  }

  /** Fallback: /products/<handle> links from this page and /collections/all. */
  async function collectLinks() {
    const first = handlesFromDoc(document);
    let more = [];
    try {
      const r = await fetch('/collections/all', { credentials: 'same-origin' });
      if (r.ok) more = handlesFromDoc(new DOMParser().parseFromString(await r.text(), 'text/html'));
    } catch { /* ignore */ }
    if (new Set([...first, ...more]).size < 3) {                    // last resort: Shopify's product sitemap
      try {
        const r = await fetch('/sitemap_products_1.xml', { credentials: 'same-origin' });
        if (r.ok) {
          for (const m of (await r.text()).matchAll(/<loc>[^<]*\/products\/([^<\/?#]+)[^<]*<\/loc>/g)) {
            try { more.push(decodeURIComponent(m[1]).toLowerCase()); } catch { more.push(m[1].toLowerCase()); }
          }
        }
      } catch { /* ignore */ }
    }
    return Array.from(new Set([...first, ...more])).slice(0, 40);
  }

  async function productInfo(handle) {
    try {
      const r = await fetch(`/products/${encodeURIComponent(handle)}.js`, { credentials: 'same-origin' });
      if (!r.ok) return null;
      return trimProduct({ ...(await r.json()), handle });
    } catch { return null; }
  }

  // ── 3. prepare the page: close pop-ups, scroll slowly, wait for widgets ────
  function dismissPopups(rules) {
    const P = rules.popups, textRes = compile(P.closeTexts);
    let clicked = 0;
    for (const c of qsa(P.containers.join(','))) {
      if (clicked >= 3) break;
      if (!isVisible(c)) continue;
      const pos = getComputedStyle(c).position;
      if (!(c.getAttribute('role') === 'dialog' || pos === 'fixed' || pos === 'sticky' || pos === 'absolute')) continue;
      const cands = new Set(qsa(P.closeSelectors.join(','), c));
      qsa('button, [role="button"], a', c).forEach((b) => { if (textRes.some((r) => r.test(norm(b.textContent)))) cands.add(b); });
      for (const b of cands) {
        if (!isVisible(b)) continue;
        if (b.type === 'submit') continue;                 // never submit anything
        if (/add to cart|checkout|buy now|subscribe|sign up|accept/i.test(norm(b.textContent))) continue;
        b.click(); clicked++; break;
      }
    }
    return clicked;
  }

  async function prepare({ rules, timeoutMs = 10000 }) {
    dismissPopups(rules);
    await sleep(300);

    let lastMutation = Date.now();
    const mo = new MutationObserver(() => { lastMutation = Date.now(); });
    mo.observe(document.documentElement, { childList: true, subtree: true });

    const step = Math.max(300, Math.floor(window.innerHeight * 0.6));
    let y = 0, steps = 0;
    while (steps < 80) {                                   // hard cap for endless pages
      const maxY = document.documentElement.scrollHeight - window.innerHeight;
      if (y >= maxY) break;
      y = Math.min(y + step, maxY);
      window.scrollTo(0, y);
      await sleep(350);
      steps++;
    }

    const start = Date.now();                              // wait for widgets; stop early when stable
    while (Date.now() - start < timeoutMs) {
      if (Date.now() - start >= 1500 && Date.now() - lastMutation >= 1500) break;
      await sleep(250);
    }
    mo.disconnect();
    dismissPopups(rules);
    return { steps, waitedMs: Date.now() - start, height: document.documentElement.scrollHeight };
  }

  // ── 4. detection ───────────────────────────────────────────────────────────
  function detect({ rules: R, anchor, catalog = [], opts = {} }) {
    const typeDefs = Object.keys(R.types).map((k) => ({ key: k, strength: R.types[k].strength, res: compile(R.types[k].patterns) }));
    const strengthOf = (k) => R.types[k] ? R.types[k].strength : 'strong';
    const qtyRes = compile(R.quantityPatterns);
    const merchRes = compile(R.productFilter && R.productFilter.merchOrSample);
    const excl = R.excludeContainers.join(',');
    const stop = new Set(R.titleStopwords);
    const anchorHandle = String(anchor.handle || '').toLowerCase();
    const vis = (el) => isVisible(el, opts);
    const inExcluded = (el) => { try { return !!el.closest(excl); } catch { return false; } };

    const catBy = new Map(catalog.map((p) => [String(p.handle).toLowerCase(), p]));
    const catTitles = catalog.map((p) => ({ handle: String(p.handle).toLowerCase(), title: norm(p.title).toLowerCase() })).filter((t) => t.title.length >= 6);
    const abs = (h) => `${location.origin}/products/${h}`;

    // ---- products inside a container ---------------------------------------
    function handlesIn(el) {
      const set = new Set();
      qsa('a[href*="/products/"]', el).forEach((a) => { if (!inExcluded(a)) { const h = handleFromHref(a.getAttribute('href')); if (h) set.add(h); } });
      qsa('[data-product-handle], [data-handle]', el).forEach((n) => {
        const h = String(n.getAttribute('data-product-handle') || n.getAttribute('data-handle') || '').toLowerCase();
        if (h && /^[a-z0-9][a-z0-9-_]*$/.test(h)) set.add(h);
      });
      return set;
    }

    function extractProducts(container) {
      const map = new Map();
      const add = (h, title) => {
        if (!h) return;
        const e = map.get(h) || { handle: h, title: '', url: abs(h) };
        const cat = catBy.get(h);
        const t = cat ? cat.title : norm(title);
        if (t && (!e.title || (!cat && t.length > e.title.length && t.length <= 140))) e.title = t;
        map.set(h, e);
      };
      qsa('a[href*="/products/"]', container).forEach((a) => {
        if (inExcluded(a)) return;
        const img = a.querySelector('img');
        add(handleFromHref(a.getAttribute('href')), a.getAttribute('aria-label') || a.getAttribute('title') || a.textContent || (img && img.alt) || '');
      });
      qsa('[data-product-handle], [data-handle]', container).forEach((n) => {
        const h = String(n.getAttribute('data-product-handle') || n.getAttribute('data-handle') || '').toLowerCase();
        if (h && /^[a-z0-9][a-z0-9-_]*$/.test(h)) add(h, n.getAttribute('data-product-title') || '');
      });
      // widgets that show titles without links: match catalog titles in the visible text
      const text = norm(textOf(container)).toLowerCase();
      catTitles.forEach((t) => { if (!map.has(t.handle) && text.includes(t.title)) add(t.handle, ''); });
      return Array.from(map.values());
    }

    // ---- 1) text layer: headings / labels ----------------------------------
    const ownText = (el) => { let s = ''; for (const n of el.childNodes) if (n.nodeType === 3) s += n.nodeValue + ' '; return norm(s); };
    const headingLike = (el, own) => {
      if (/^(H[1-6]|BUTTON|STRONG|B|LEGEND|SUMMARY|LABEL)$/.test(el.tagName)) return true;
      if (/title|heading|header|label|caption|headline/i.test(`${el.className} ${el.id}`)) return true;
      return !!el.parentElement && norm(el.parentElement.textContent) === own;   // standalone label
    };

    const heads = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (SKIP_TAGS.has(el.tagName.toUpperCase())) continue;
      const own = ownText(el);
      if (own.length < 3 || own.length > 80) continue;
      const def = typeDefs.find((t) => t.res.some((r) => r.test(own)));
      if (!def) continue;
      if (!(headingLike(el, own) || own.length <= 40)) continue;
      if (inExcluded(el) || !vis(el)) continue;
      heads.push({ el, key: def.key, text: own });
    }

    function findContainer(h) {
      let el = h.el.parentElement, best = null, levels = 0;
      while (el && el !== document.body && el !== document.documentElement && levels < 7) {
        // never swallow a different kind of widget (a YMAL heading blocks strong widgets and vice-versa)
        const clash = heads.some((o) => o !== h && (o.key === 'ymal') !== (h.key === 'ymal') && el.contains(o.el));
        if (clash) return best;
        if (!opts.ignoreVisibility && el.getBoundingClientRect().height > (h.key === 'ymal' ? 2600 : 1600)) return best;
        const handles = handlesIn(el);
        if (handles.size > 40) return best;
        if (handles.size > 0) {
          best = el;
          if (Array.from(handles).some((x) => x !== anchorHandle)) return el;
        }
        el = el.parentElement; levels++;
      }
      return best;
    }

    const candidates = new Map(); // container element → candidate
    const upsert = (el, c) => {
      const prev = candidates.get(el);
      if (!prev) candidates.set(el, c);
      else { if (c.app && !prev.app) prev.app = c.app; if (!prev.headText && c.headText) prev.headText = c.headText; }
    };
    for (const h of heads) {
      const container = findContainer(h) || h.el;
      upsert(container, { el: container, key: h.key, headText: h.text, app: null, fromText: true });
    }

    // ---- 2) app fingerprint layer ------------------------------------------
    const pageHtml = document.documentElement.innerHTML.toLowerCase();
    const appsOnPage = R.apps.filter((a) => a.hints.some((x) => pageHtml.includes(x.toLowerCase())) || a.selectors.some((s) => qs(s))).map((a) => a.name);

    const appOf = (container) => {
      const html = container.outerHTML.toLowerCase();
      return R.apps.find((a) =>
        a.selectors.some((s) => { try { return container.matches(s) || container.querySelector(s) || container.closest(s); } catch { return false; } }) ||
        a.hints.some((x) => html.includes(x.toLowerCase()))) || null;
    };

    for (const app of R.apps) {
      if (!app.selectors.length) continue;
      const els = qsa(app.selectors.join(',')).filter((e) => vis(e) && !inExcluded(e));
      const outer = els.filter((e) => !els.some((o) => o !== e && o.contains(e)));
      for (const el of outer) {
        let key = null, headText = '';
        for (const d of el.querySelectorAll('*')) {          // a recognisable heading inside the widget?
          if (SKIP_TAGS.has(d.tagName.toUpperCase())) continue;
          const own = ownText(d);
          if (own.length < 3 || own.length > 80) continue;
          const def = typeDefs.find((t) => t.res.some((r) => r.test(own)));
          if (def) { key = def.key; headText = own; break; }
        }
        upsert(el, { el, key: key || app.defaultType, headText, app: app.name, fromText: !!key });
      }
    }

    // ---- 3) classification ---------------------------------------------------
    const tokens = (s) => new Set(norm(s).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !stop.has(w)));
    const typeFreq = new Map();
    catalog.forEach((p) => { const t = norm(p.product_type || p.type).toLowerCase(); if (t) typeFreq.set(t, (typeFreq.get(t) || 0) + 1); });
    const isGenericType = (t) => !!t && catalog.length > 0 && (typeFreq.get(t) || 0) / catalog.length > 0.5;
    const isMerch = (p) => {
      const cat = catBy.get(p.handle);
      const title = (cat && cat.title) || p.title || '';
      const type = (cat && (cat.product_type || cat.type)) || '';
      return merchRes.some((r) => r.test(title) || r.test(type));
    };

    function kindDiffers(p, allDiff) {
      const b = catBy.get(p.handle);
      const at = norm(anchor.type).toLowerCase(), bt = norm(b && (b.product_type || b.type)).toLowerCase();
      if (at && bt && at !== bt) return true;
      if (at && bt && at === bt && !isGenericType(at)) return false;
      // same/unknown type → compare distinctive title words (brand words common to all are ignored)
      const sets = [tokens(anchor.title), ...allDiff.map((q) => tokens((catBy.get(q.handle) || q).title))];
      const tbAll = tokens((b && b.title) || p.title);
      if (!sets[0].size || !tbAll.size) return null;                 // no title data → cannot compare
      const common = new Set(Array.from(sets[0]).filter((w) => sets.every((s) => s.has(w))));
      const ta = new Set(Array.from(sets[0]).filter((w) => !common.has(w)));
      const tb = new Set(Array.from(tbAll).filter((w) => !common.has(w)));
      if (!ta.size || !tb.size) return false;                        // nothing distinctive → same kind
      const inter = Array.from(ta).filter((w) => tb.has(w)).length;
      return inter / Math.min(ta.size, tb.size) < 0.34;
    }

    const offers = [];
    for (const c of candidates.values()) {
      const shown = extractProducts(c.el);
      const diff = shown.filter((p) => p.handle !== anchorHandle);
      const text = norm(textOf(c.el)).toLowerCase();
      const qty = qtyRes.some((r) => r.test(text));
      const app = c.app || (appOf(c.el) || {}).name || null;
      const appDef = R.apps.find((a) => a.name === app) || {};
      let title = c.headText;
      if (!title) {
        const t = qsa('h1,h2,h3,h4,h5,h6,[class*="title"],[class*="heading"]', c.el).map((e) => norm(e.textContent)).find((s) => s.length >= 3 && s.length <= 100);
        title = t || '';
      }
      const base = { title, app, products: diff, shownCount: shown.length, _el: c.el };

      if (c.key === 'ymal') {
        if (!diff.length) {
          offers.push({ ...base, type: 'ymal', strength: 'secondary', classification: 'ymal', confidence: 'likely', differentProducts: false,
            note: 'related-products heading seen but products could not be read' });
          continue;
        }
        const nonMerch = diff.filter((p) => !isMerch(p));
        if (!nonMerch.length) {
          offers.push({ ...base, type: 'ymal_alternatives', strength: 'none', classification: 'ymal_alternatives',
            confidence: 'confirmed', differentProducts: false, note: 'only merch shown' });
          continue;
        }
        const verdicts = nonMerch.map((p) => kindDiffers(p, nonMerch)).filter((v) => v !== null);
        const different = verdicts.filter(Boolean).length;
        const complementary = verdicts.length > 0 && different / verdicts.length >= 0.5;
        offers.push({ ...base, type: complementary ? 'ymal' : 'ymal_alternatives',
          strength: complementary ? 'secondary' : 'none', classification: complementary ? 'ymal' : 'ymal_alternatives',
          confidence: 'confirmed', differentProducts: complementary,
          note: verdicts.length ? '' : 'could not compare product kinds (no type/title data)' });
        continue;
      }

      if (diff.length >= 1) {
        offers.push({ ...base, type: c.key, strength: 'strong', classification: 'offer', confidence: 'confirmed', differentProducts: true, note: '' });
        continue;
      }

      // no different product visible
      if (c.key === 'bogo' || c.key === 'bxgy' || qty || appDef.quantityLeaning) {
        offers.push({ ...base, type: 'quantity_only', strength: 'none', classification: 'quantity_only', confidence: 'confirmed', differentProducts: false,
          note: c.key === 'bogo' || c.key === 'bxgy' ? `${c.key} with the same product only` : 'quantity / multipack tiers only' });
      } else if (c.fromText || c.app) {
        offers.push({ ...base, type: c.key, strength: 'strong', classification: 'offer', confidence: 'likely', differentProducts: false,
          note: 'offer text or app seen but products could not be read' });
      }
    }

    // ---- 4) tidy: dedupe, sort, remember elements for reveal() ---------------
    const seen = new Map();
    for (const o of offers) {
      const k = `${o.type}|${o.products.map((p) => p.handle).sort().join(',')}|${o.products.length ? '' : o.title}`;
      const prev = seen.get(k);
      if (!prev) seen.set(k, o);
      else { if (o.app && !prev.app) prev.app = o.app; if (o._el.contains(prev._el) === false && prev._el.contains(o._el)) prev._el = o._el; }
    }
    const rank = (o) => (o.strength === 'strong' && o.confidence === 'confirmed' ? 0 : o.strength === 'strong' ? 1 : o.strength === 'secondary' ? 2 : 3);
    const out = Array.from(seen.values()).sort((a, b) => rank(a) - rank(b));
    PC._last = out.map((o) => o._el);
    return {
      appsOnPage,
      offers: out.map((o, i) => { const { _el, ...rest } = o; return { ...rest, idx: i }; })
    };
  }

  // ── 5. bring a detected widget into view and report where it is ─────────────
  async function reveal(idx) {
    const el = PC._last && PC._last[idx];
    if (!el || !el.isConnected) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    await sleep(600);
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, vw: window.innerWidth, vh: window.innerHeight };
  }

  // ── 6. curated-bundle links ("Buy in Bundle & Save" in the menu or on the page) ──
  function scanBundleLinks(rules) {
    const textRes = compile(rules.bundleHints.linkText), hrefRes = compile(rules.bundleHints.hrefPatterns);
    const out = [], seen = new Set();
    for (const a of qsa('a[href]')) {
      const href = a.getAttribute('href') || '';
      if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) continue;
      const text = norm(a.textContent).slice(0, 80);
      if (!(textRes.some((r) => r.test(text)) || hrefRes.some((r) => r.test(href)))) continue;
      let url; try { url = new URL(href, location.href).href; } catch { continue; }
      if (seen.has(url)) continue;
      seen.add(url); out.push({ text, url });
      if (out.length >= 5) break;
    }
    return out;
  }

  // ── 7. competitor apps: which bundle / upsell / volume-discount apps does this page run? ──
  const EXT_RE = /cdn\.shopify\.com\/extensions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/([a-z0-9._-]+)\//gi;
  const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

  function scanApps(rules, opts = {}) {
    const html = document.documentElement.innerHTML.toLowerCase();
    const known = rules.apps.filter((a) => a.competitor !== false);
    const apps = [];
    for (const a of known) {
      const sels = a.selectors || [];
      const widget = sels.some((s) => qsa(s).some((e) => isVisible(e, opts)));
      const installed = widget || sels.some((s) => qs(s)) || (a.hints || []).some((h) => html.includes(h.toLowerCase()));
      if (installed) apps.push({ name: a.name, category: a.category || 'other', proof: widget ? 'widget' : 'installed' });
    }

    // Theme app extensions load from cdn.shopify.com/extensions/<uuid>/<app-folder>-<version>/…
    const hints = known.flatMap((a) => a.hints || []).map((h) => h.toLowerCase());
    const names = known.map((a) => squash(a.name));
    const nameRes = compile(rules.competitors.nameHints), ignoreRes = compile(rules.competitors.ignore);
    const folders = new Set();
    for (const m of html.matchAll(EXT_RE)) folders.add(m[1]);
    const extensions = [];
    for (const folder of folders) {
      if (hints.some((h) => folder.includes(h)) || names.some((n) => squash(folder).includes(n))) continue;   // already reported above
      const slug = folder.replace(/(-\d+)+$/, '') || folder;                                              // drop the version suffix
      if (ignoreRes.some((r) => r.test(slug))) continue;
      extensions.push({ folder, slug, competitor: nameRes.some((r) => r.test(slug)) });
    }
    return { apps, extensions };
  }

  const PC = { probe, getCatalog, collectLinks, productInfo, prepare, detect, reveal, scanBundleLinks, scanApps, _last: [] };

  window.__sagaPC = PC;
})();
