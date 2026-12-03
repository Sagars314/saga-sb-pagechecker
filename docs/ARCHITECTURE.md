# Architecture

How Saga PageChecker is built, how its parts talk to each other, and why it is shaped this way.
For *what it does* and how to run it, see [README.md](../README.md). The original v1 requirements are in [SPEC.md](../SPEC.md); the differences are listed in section 14.

---

## 1. The big picture

Four kinds of code run in four places:

```
 ┌───────────────┐  messages   ┌──────────────────────────────────────────────┐
 │ UI pages      │────────────▶│ SERVICE WORKER (background)                  │
 │  popup        │ start /     │  run-engine     queue · pacing · state       │
 │  report       │ control     │  store-checker  one store's workflow         │
 │  options      │◀────────────│  browser.js     window · tab · capture · notify
 └──────┬────────┘  storage    └───┬───────────────┬───────────────┬──────────┘
        │ onChanged                │ scripting     │ storage       │ native messaging
        │ (read-only)              │ executeScript │ IndexedDB     │ (optional)
        ▼                          ▼               ▼               ▼
 chrome.storage.local      ┌──────────────────┐   runs, settings   ┌────────────────────┐
 IndexedDB (screenshots)   │ STORE'S TAB      │   screenshots      │ native-host/       │
                           │  page-tools.js   │                    │ pagechecker_host.py│──▶ <project>/output/
                           │  window.__sagaPC │                    └────────────────────┘
                           └──────────────────┘
```

- **The service worker is the only writer of run state.** It decides which store/page is next, waits, navigates the tab, and records results.
- **The page script (`page-tools.js`) is the only code that reads store pages.** It is injected into the working tab and exposes one global with a handful of methods. The worker calls them one at a time and gets plain JSON back.
- **The UI pages never talk to the page script and never mutate run state.** They send two kinds of message (`start`, `control`) and otherwise just *read* `chrome.storage` and re-render when it changes. (The dashboard's **Save results** button also talks to the output helper, but only to copy data out.)
- **The output helper is optional.** It is a separate Python process started by the browser on demand; the extension works fully without it.

There is no backend. Everything lives in the browser profile, plus the optional copy in `output/`.

---

## 2. Folder layout

```
saga-sb-pagechecker/
├─ manifest.json
├─ SPEC.md · README.md · docs/ARCHITECTURE.md
├─ icons/
├─ src/
│  ├─ config/
│  │   └─ detection-rules.js     ★ the ONE config: patterns, app hints, exclusions, filters, defaults
│  ├─ background/                (service worker, ES modules)
│  │   ├─ service-worker.js      entry: message router + resume-on-startup
│  │   ├─ run-engine.js          queue, pacing, pause/resume/skip/stop, blocks, restart recovery
│  │   ├─ store-checker.js       per-store workflow
│  │   └─ browser.js             window/tab/scripting/capture/notification wrappers + signals
│  ├─ content/
│  │   └─ page-tools.js          injected page reader: probe · catalog · links · prepare · detect · reveal
│  ├─ lib/                       (no UI; only storage, screenshots, hostfs and browser.js touch chrome.*)
│  │   ├─ domain.js              normaliseDomain
│  │   ├─ csv.js                 parse input CSV · build results CSV
│  │   ├─ products.js            which product pages to visit · curated bundles in the catalog
│  │   ├─ result.js              result model + roll-up of evidence → summary and stack-worthy fields
│  │   ├─ competitors.js         merge per-page app scans into a store's competitor list
│  │   ├─ screenshots.js         crop to widget · keep in IndexedDB · copy via the helper
│  │   ├─ hostfs.js              client for the output helper (never throws)
│  │   ├─ storage.js             settings, runs (storage.local), screenshots (IndexedDB)
│  │   ├─ util.js                sleep, random delays, timestamps, ids
│  │   └─ dom.js                 h() element builder (no innerHTML) + send()
│  ├─ popup/                     controls + progress
│  ├─ report/                    dashboard: new run, results, evidence, save
│  ├─ options/                   settings form
│  └─ ui.css                     shared look
├─ native-host/
│  ├─ pagechecker_host.py        the output helper (stdlib-only Python)
│  └─ install.py                 registers the helper with Chromium-based browsers (Linux)
├─ output/                       created by the helper; results CSV + screenshots/ (git-ignored)
└─ tests/                        node:test; detector tests run page-tools.js in jsdom against fixtures
```

Rule of thumb for where code goes:

| If it… | …it belongs in |
|---|---|
| is a pattern, keyword, app hint, exclusion, product filter or default | `config/detection-rules.js` |
| reads or interacts with the store page | `content/page-tools.js` |
| decides *what happens next* in a store | `background/store-checker.js` |
| decides *when* and *whether the run continues* | `background/run-engine.js` |
| is a pure function (no `chrome.*`) | `lib/` (so it can be unit-tested in Node) |
| writes outside the browser | `native-host/`, reached only through `lib/hostfs.js` |

---

## 3. The run lifecycle

### 3.1 State machine

```
            start                 Block/captcha detected, or Pause
 (none) ──────────▶ running ──────────────────────────────▶ paused
                      │ ▲                                      │
                      │ └──────── Resume (retry store) ────────┤
                      │         Skip (finalise store, go on) ──┘
                      │
          all stores done │ Stop
                      ▼       ▼
                  finished  stopped
```

Persisted shape (`chrome.storage.local["run:<id>"]`):

```js
run = {
  id, createdAt, state,            // 'running' | 'paused' | 'finished' | 'stopped'
  pauseReason,                     // text shown in popup/dashboard
  settings,                        // snapshot taken at start
  stores: [{ domain, done, result, pendingBlock }],   // pendingBlock: 'blocked' | 'captcha' | null
  current: { domain, step, url, at },                 // live "what is it doing now"
  windowId, tabId, finishedAt
}
```

Other keys: `settings`, `runIndex` (run ids, newest first), `activeRunId`.

### 3.2 The loop (`run-engine.js`)

```
loop:
  load active run → stop unless state == running
  pick first store with done == false   (none → finish)
  ensure working window/tab exists
  result = checkStore(...)              ← may throw BlockSignal / ControlSignal
  store.done = true; save; copy CSV to output/ (fire-and-forget)
  wait 20–30 s (interruptible)
  repeat
```

Key properties:

- **Persist after every step.** `ctx.step()` writes `run.current`, and finishing a store writes the result. The UI updates live from `storage.onChanged`.
- **Interruptible waiting.** `wait(ms)` sleeps in ≤500 ms slices and checks a `signal` variable, so Pause/Stop/Skip react quickly even during a 30 s delay. `checkpoint()` does the same check before each navigation.
- **Signals are exceptions.** `BlockSignal` (captcha/block) and `ControlSignal` (pause/stop/skip) are thrown from deep inside the workflow and caught only in the loop, so `store-checker.js` stays linear and readable.
- **Restart recovery.** On service-worker start (`resumeOnStartup()`), a run in state `running` re-enters the loop and continues with the first unfinished store. The store that was in flight restarts from its first page. The working window is re-created if it no longer exists.
- **Keep-alive.** MV3 service workers are suspended when idle; while looping, a 20 s interval calls a cheap extension API to reset the idle timer.
- **`finish()`** closes the working window, writes the final CSV copy, and shows a "Run finished/stopped" notification.

### 3.3 Blocks

When any page probe reports `blocked` or `captcha`:

1. the store keeps `pendingBlock = kind`, and the run goes to `paused` with an explanatory `pauseReason`;
2. a browser notification is shown;
3. **Resume** clears the flag and retries that store; **Skip** finalises it with `status = blocked | captcha`.

Nothing in the code attempts to solve or bypass a block.

---

## 4. The per-store workflow (`store-checker.js`)

```
visit(homepage) ── probe ──▶ block?        → BlockSignal
                             password?     → status store_closed
                             age gate?     → status age_gate
                             not Shopify?  → status not_shopify   (DOM hints OR window.Shopify in MAIN world)
scanBundleLinks()   "Bundle & Save"-style links anywhere on the homepage, menu included
scanApps()          competitor apps on the homepage (and again on every product page below)
find products       (section 5)
res.bundles = catalog bundle/stack/kit products + those links          ← the curated_bundle signal
no picks at all?    → status no_product_pages (+ note), still scored via summarise()
for each picked product:
   wait 8–15 s (interruptible) → navigate → inject → probe (block / password / age gate / 404)
   prepare()   close pop-ups · scroll slowly to bottom · wait ≤10 s for the DOM to settle
   probe again (blocks can appear after load)
   detect()    → offers[] + appsOnPage[]
   screenshots for real offers and complementary related products (≤3 per page)
   record evidence
   stop early if a strong, confirmed offer exists (setting)
summarise() → offer fields, stack_worthy / stack_signals, example, app, notes
```

Unexpected errors become `status = error` with the message in `notes`. Only `BlockSignal`/`ControlSignal` are re-thrown. Every call into the page goes through `browser.js › call()`, which wraps the page method in try/catch and reports failures as readable errors (a page exception otherwise comes back as an empty result).

### Result model (`lib/result.js`)

```js
result = {
  domain, checkedAt, status,           // done | blocked | captcha | age_gate | store_closed | not_shopify | no_product_pages | error
  offerFound: 'YES'|'NO',              // YES only for a STRONG, CONFIRMED offer widget
  stackWorthy: 'YES'|'NO',             // any stack signal
  stackSignals: ['widget','curated_bundle','related_products'],
  bundles: [{ source: 'catalog'|'link', title, url }],
  appScans: [...], competitors: [{ name, category, proof, pages }], otherApps: [slug],   // proof: widget | installed | name_match
  offerTypes: [...], confidence,       // confirmed | likely | none
  widgetTitle, differentProducts, example, appDetected,
  pagesChecked: [url], screenshots: [file], notes: [text],
  evidence: [{ url, anchorTitle, appsOnPage, offers: [offer] }]
}
offer = { type, strength, classification, confidence, title, app, products:[{handle,title,url}], note, screenshot? }
```

`summarise()` rules:

| Field | Rule |
|---|---|
| `offerFound` | YES if any offer is strong **and** confirmed |
| `stackSignals` | `widget` if the above; `curated_bundle` if `bundles` is non-empty; `related_products` if a complementary related-products offer is confirmed |
| `stackWorthy` | YES if there is at least one signal |
| `appDetected` | the app behind the best offer only. Apps seen on a page are listed in `competitor_apps` / `other_apps_seen` |
| `notes` | quantity-only, alternatives, likely, curated bundle seen, relaxed page selection, … |

`resultToRow()` in `lib/csv.js` maps this 1:1 to the 18 CSV columns. `competitors` and `otherApps` come from `mergeAppScans()` (`lib/competitors.js`), which keeps the strongest proof per app across the pages scanned and counts on how many pages each was seen. A failed app scan only adds a note; it never fails the store.

---

## 5. Choosing which pages to visit (`lib/products.js`)

Sources, in order: `/products.json?limit=250` (same origin, from inside the tab); otherwise product links on the homepage and `/collections/all`; otherwise the product sitemap `/sitemap_products_1.xml`. For link-based sources, up to 12 products are fetched through `/products/<handle>.js` to learn title, type, price and stock.

`pickProductsDetailed(items, rules, max)` tries four levels and returns the first that has candidates, with the level used:

| Level | Allows | Notes |
|---|---|---|
| 0 | regular, in-stock products with price > 0 | preferred |
| 1 | + bundle / kit / stack products | `notes`: "only bundle/kit pages were available" |
| 2 | + merch and sample-type products | |
| 3 | + out-of-stock and $0 products | |

Gift cards and shipping protection are excluded at every level. Matching uses the product **title and type only**: tags are too noisy (regular products are often tagged "Bundle" or "Stack"). Within a level, the first 12 candidates in listing order are considered and the highest-priced `max` are kept. `no_product_pages` therefore means "no product URL could be found at all".

`bundleProducts()` is separate: it finds in-stock bundle/stack/kit products in the catalog (title, type **and** tags, using `bundleHints.productText`) for the `curated_bundle` signal.

---

## 6. Detection (`content/page-tools.js`)

The injected script exposes `window.__sagaPC`:

| Method | Purpose |
|---|---|
| `probe(rules)` | Classify the loaded page: block/captcha, password page, age gate, Shopify DOM hints, HTTP status |
| `getCatalog()` / `collectLinks()` / `productInfo(handle)` | Same-origin fetches used to find products and learn their type/tags/titles/prices |
| `scanApps(rules)` | Competitor apps on the page: known apps by visible widget (`widget`) or script/markup (`installed`), plus theme-app-extension folders (`cdn.shopify.com/extensions/<uuid>/<folder>/`) classified by name hints and an ignore list |
| `scanBundleLinks(rules)` | Links whose text or `/collections/…` URL looks like a bundle/stack/kit/build-your-own, anywhere on the page (menus included) |
| `prepare({rules, timeoutMs})` | Dismiss pop-ups (only via clear close/decline controls, never submit), scroll slowly, wait until DOM mutations stop |
| `detect({rules, anchor, catalog})` | The two-layer detector (below) |
| `reveal(idx)` | Scroll a detected widget to the centre and return its rectangle for cropping |

All patterns arrive as the `rules` argument (serialised from `detection-rules.js`), so the script contains **no hard-coded detection data**.

### 6.1 Two layers, then classification

1. **Text layer.** Walk every element whose *own* text is a short label matching a type's patterns (case-insensitive). It must look like a heading/label, be visible, and not sit inside an excluded container (header, footer, nav, recently viewed, cart drawer, product description). From each match, climb ≤7 ancestors to the smallest container holding product links to something other than the anchor. Climbing stops at containers that are too tall (2600 px for related-products sections, 1600 px otherwise), hold >40 products, or would swallow a different kind of widget (a related-products heading and a strong-offer heading never share a container).
2. **App fingerprint layer.** For each app in the config, find widget roots by CSS selector (outermost match wins) and name apps by hint substrings in the widget/page HTML. If the widget has no recognisable heading, the app's `defaultType` is used.
3. **Products shown.** Product links (`/products/<handle>`), `data-product-handle` attributes, and (for widgets that render titles without links) catalog titles found in the container text. The **anchor's handle is removed**; variants share the anchor's handle, so they vanish too.
4. **Classify:**

| Situation | Result |
|---|---|
| Strong type, ≥1 different product | `strength: strong`, `confidence: confirmed` → counts as `widget` |
| `bogo`/`bxgy`, quantity wording, or an app flagged `quantityLeaning` (e.g. Kaching), with only the anchor shown | `quantity_only` → never counts |
| Strong type text/app seen, products unreadable | `strong` but `confidence: likely` → recorded, `offer_found` stays NO |
| `ymal`, most shown products a different kind from the anchor | `ymal` (secondary, confirmed) → `related_products` signal |
| `ymal`, same kind (flavour/size alternatives) | `ymal_alternatives` → does not count |
| `ymal` heading seen but no products readable | `ymal`, `confidence: likely` → note only |

"Different kind" compares `product_type` (when specific, i.e. not shared by over half the catalog), otherwise distinctive title words after removing words common to every product (brand names, flavours, sizes). Unknown data is treated conservatively.

Results are de-duplicated (same type + same products), sorted strongest-first, and the matched elements are remembered in `PC._last` so `reveal(idx)` can find them again.

### 6.2 Why detection is split from navigation

`detect()` is a pure function of *DOM + rules + anchor + catalog*. That is what makes it testable: `tests/detect.test.js` loads the real file into jsdom and runs it on HTML fixtures (FBT, renamed "Pair It With", Kaching quantity tiers, "You May Also Love", a 20-product carousel, a bundle link in the menu, a sitemap fallback, an empty page).

---

## 7. Screenshots and the output folder

1. `reveal(idx)` scrolls the widget to the centre and returns its viewport rectangle.
2. `chrome.tabs.captureVisibleTab(windowId)` captures the visible area. It needs a **visible, active tab** and the literal `<all_urls>` host permission. If the first capture fails, the window is focused once and retried. Captures are spaced ~700 ms apart because the browser rate-limits them.
3. `lib/screenshots.js` crops with `OffscreenCanvas`, scaled by `bitmap.width / viewportWidth` to handle device pixel ratio, with a 12 px margin.
4. The PNG is stored in IndexedDB (dashboard thumbnails) and, if the helper is installed, also copied to `output/screenshots/`. File names are `<YYYY-MM-DD_HHMM>_<domain>_<n>.png`, so re-running a store never overwrites an earlier run's images, and the CSV's `screenshots` column matches the files exactly.

**Nothing is downloaded automatically.** The browser's download folder is not used except for the fallback Save dialog and the lightbox's **Save image**.

### The output helper

`native-host/pagechecker_host.py` is a browser **native messaging host**: the browser starts it when the extension calls `chrome.runtime.sendNativeMessage('com.saga.pagechecker', …)`.

- **Protocol:** each message is a 4-byte native-endian length followed by UTF-8 JSON, on stdin/stdout.
- **Messages:** `{type:'ping'}` → `{ok, dir}`; `{type:'write', name, sub:''|'screenshots', encoding:'utf8'|'base64', data}` → `{ok, path}`.
- **Safety:** names must match `^[A-Za-z0-9][A-Za-z0-9._ -]{0,150}$` (no slashes, no leading dot), `sub` is a whitelist of two folders, files are written atomically (temp file + rename), size is capped at 50 MB, and every failure is returned as `{ok:false, error}`.
- **Where it writes:** `<project>/output`, computed from its own location (one level above `native-host/`); override with `PAGECHECKER_OUTPUT`.
- **Registration:** `native-host/install.py <extension-id>` writes `com.saga.pagechecker.json` into the `NativeMessagingHosts` folder of each supported browser profile found under `~/.config`, with `allowed_origins` limited to that extension ID. The ID depends on the folder the extension was loaded from.
- **Client:** `lib/hostfs.js` exposes `sendToHost`, `writeToHost` and `saveRunCsv`. They always resolve (never throw), so a missing helper can never break a run. `saveRunCsv(run)` writes every finished store's row to `output/pagecheck_results_<stamp>.csv`, overwriting the same file each time.
- **When files are written:** screenshots right after capture; the CSV after each store and in `finish()`; and everything for any run when the dashboard's **Save results** is pressed.

---

## 8. Persistence

| Data | Where | Why |
|---|---|---|
| Settings | `chrome.storage.local["settings"]` | Small, read often |
| Runs and results | `chrome.storage.local["run:<id>"]` + `runIndex` + `activeRunId` | UI pages get live updates via `onChanged` |
| Screenshot images | IndexedDB `pagechecker/shots`, key `<runId>/<name>` | Images are too large for storage.local |
| `unlimitedStorage` | permission | Lifts the 10 MB storage.local quota for long runs |

Deleting a run removes its storage key, index entry and IndexedDB screenshots; files already copied to `output/` or Downloads are untouched. Reloading the extension keeps all of this; removing it, or loading it from a different folder (which changes its ID), does not.

---

## 9. Safety and politeness (built into the structure)

- **One store, one tab, one window at a time**; delays are randomised within the configured ranges.
- The page script has **no code path** that submits forms, logs in, clicks add-to-cart/checkout, or touches cart data. Pop-up dismissal only clicks elements that match close/dismiss/decline selectors or exact texts, and refuses submit buttons and anything whose text contains "add to cart", "checkout", "subscribe", "sign up" or "accept".
- Blocks and age gates are **detected and reported, never bypassed**.
- No analytics, no external servers. The only network traffic is page loads and same-origin fetches to the store being checked.
- The UI builds DOM with `h()` (text nodes only) because every title/URL shown comes from a third-party page.
- The output helper accepts nothing but whitelisted plain file names, and the browser only lets the extension whose ID is registered start it.

---

## 10. Design decisions

| Decision | Reason |
|---|---|
| **`stack_worthy` is the headline; `offer_found` stays strict** | The business question is whether a store's products can be stacked, not whether it runs an offer app. Hand-built bundles and related-product sections are real signals; widgets remain the strongest one and keep their own column. |
| **Three signals, any one suffices** | Matches how the prospects actually look: some run FBT apps, some curate bundles, some only show related products. |
| **Plain JavaScript ES modules, no bundler** | SPEC allows "TypeScript or plain JS". No build step means load-unpacked works immediately and pure modules run unchanged under Node tests. |
| **`<all_urls>` host permission up front** | The store list is unknown at install time. It must be the literal `<all_urls>`: `chrome.tabs.captureVisibleTab` rejects `https://*/*` (found in the first pilot; guarded by a test). |
| **New-run flow lives on the dashboard, not the popup** | A native file picker can close an extension popup. The popup keeps controls and progress. |
| **Native messaging helper instead of the File System Access API** | The folder picker (`showDirectoryPicker`) was unavailable in the target browser, and it can't write without a user click or survive restarts reliably. The helper writes silently and automatically. Cost: a one-time install step, Linux only. |
| **Nothing downloaded automatically** | Auto-downloads created `Downloads/pagechecker/<run-id>` folders and one prompt per file when the browser is set to "ask where to save". Results are kept inside the extension and copied to `output/` instead. |
| **Detection rules passed in as data** | One config file to extend; the injected script stays generic and the same file works in tests. |
| **Product filter ignores tags; relaxes by levels** | Tags caused regular products to be excluded and stores to be wrongly reported as having no product pages. |
| **Text layer *and* products required for a confirmed offer** | A heading without different products is only `likely` and never sets `offer_found = YES`. |
| **Signals as exceptions (`BlockSignal`, `ControlSignal`)** | Keeps the workflow linear; one place (the loop) owns every state transition. |
| **Single writer of run state** | Avoids races between UI and worker; UI is read-only plus two message types. |
| **Same-origin `/products.json` from the page** | Uses the browser's normal session and cookies, so it doesn't trip protections that block scripted requests. |
| **Resume = retry the store from scratch** | Simpler and safer than resuming mid-page; a store is only a few pages. |
| **`app_detected` only names the app behind an offer** | An app being installed proves nothing. Apps merely present are listed in `notes`. |
| **Errors from the page are surfaced, not swallowed** | An exception inside an injected script otherwise returns an empty result and looks like a mystery crash. |

---

## 11. Extending

| Task | Do this |
|---|---|
| Recognise a new heading wording or language | Add a regex string to the type's `patterns` in `detection-rules.js` |
| Add or fix an app fingerprint | Add/edit an entry in `RULES.apps` (`selectors`, `hints`, `defaultType`; `quantityLeaning: true` for quantity-tier apps) |
| Ignore another page region | Add a selector to `excludeContainers` |
| Change which product pages are visited | `productFilter` (`alwaysExclude`, `merchOrSample`, `bundleText`, `excludeTypes`) |
| Add a competitor app | Add an entry to `RULES.apps` (`name`, `category`, `hints`, optional `selectors`); tune `RULES.competitors.nameHints` / `ignore` for unknown apps |
| Change what counts as a curated bundle | `bundleHints` (`productText`, `linkText`, `hrefPatterns`) |
| Change defaults | `DEFAULT_SETTINGS` (and the form in `src/options`) |
| New offer type | Add the key to `RULES.types` (priority = key order) |
| Add a detector test | Drop an HTML file in `tests/fixtures/` and add a case in `tests/detect.test.js` |

---

## 12. Tests

`npm test` runs 28 tests with `node:test`:

- `tests/lib.test.js`: domain and CSV parsing, product picking and relaxation levels, bundle products, result roll-up and stack-worthy rules, CSV columns, manifest permission.
- `tests/detect.test.js`: the real `page-tools.js` in jsdom against the fixtures in `tests/fixtures/`.
- `tests/competitors.test.js`: merging app scans, result and CSV fields.
- `tests/host.test.js`: the helper as a subprocess (ping, writes, refusal of path tricks and bad input) and the installer in a temporary `HOME`.
- `tests/hostfs.test.js`: the client with a mocked `chrome.runtime`.

What the tests cannot cover: real browser behaviour (screenshots, native messaging, live store markup). Those are checked by running stores.

---

## 13. Known limits and things to watch

- **App fingerprints are starting hints**, taken from earlier investigation. Confirm on real pages; fix them in the config. The competitor seeds added later are unverified, and `name_match` can mislabel an app whose folder name merely sounds like a bundle app.
- **Competitors that act only in the cart drawer or at checkout can't be seen**, because the extension never adds to cart.
- **`curated_bundle` from the catalog also reads tags** and `scanBundleLinks` reads any link on the homepage that mentions bundle/stack/kit, so noisy tags or menu items can produce a false positive. Check the `notes` ("curated bundle seen: …") when a store looks surprising.
- **Related-products judgement** depends on how well the store fills in product type and titles; when it can't tell, it errs toward *not* complementary and says so in the offer's `note`.
- **Screenshots need a visible window.** If the PageChecker window is minimised or fully covered, the browser may pause rendering or refuse to capture.
- **Block detection is heuristic** (title/body text, challenge elements, visible captcha frames, HTTP 403/429). A new kind of block page may need a pattern under `RULES.block`.
- **Cart-drawer offers are out of scope** and excluded on purpose.
- **The output helper is Linux-only**, doesn't work with Snap/Flatpak browsers, and needs its install step repeated if the extension's ID changes.
- **Leftover:** `autoExportCsv` still exists in `DEFAULT_SETTINGS` but nothing reads it any more; it can be deleted.
- **Resume granularity** is per store; a restart redoes the store that was in flight.

---

## 14. Changes from the spec, and the SPEC → code map

Deliberate differences from [SPEC.md](../SPEC.md):

| SPEC | Now |
|---|---|
| §2/§3 report whether a store shows a multi-product *offer* | Primary answer is `stack_worthy` (widgets, curated bundles, related products). `offer_found` keeps the strict widget meaning. |
| §3 related products are secondary only | A confirmed complementary related-products section is a stack signal. |
| §5.2 skip bundles/kits when picking pages; none found → `no_product_pages` | Tags ignored, bundle/merch/out-of-stock pages used as a fallback, sitemap added; `no_product_pages` only when no product URL exists. Bundles are recorded as a signal instead. |
| §8.2 13 CSV columns | 18: `stack_worthy` and `stack_signals` after `offer_found`; `competitor_apps`, `competitor_proof` and `other_apps_seen` after `app_detected`. |
| §8.3 screenshots saved with `chrome.downloads` to `Downloads/pagechecker/<run-id>/` | Kept in the extension; copied to `output/screenshots/` by the helper; file names carry the run date. |
| §10 settings | "Download CSV at the end" removed; results are copied to `output/` automatically when the helper is installed. |
| §11 permissions | `unlimitedStorage` and `nativeMessaging` added; host access is `<all_urls>`. |

Where each part of the spec lives:

| SPEC section | Where |
|---|---|
| §4 Input / normalisation | `lib/domain.js`, `lib/csv.js` (`parseDomains`), dashboard new-run panel |
| §5 Per-store workflow | `background/store-checker.js`, `lib/products.js` |
| §6 Detection (text, apps, classification) | `content/page-tools.js` + `config/detection-rules.js` |
| §7 Pacing, safety, blocks | `background/run-engine.js`, `background/browser.js`, `page-tools.js` `probe`/`dismissPopups` |
| §8.1 Report page | `src/report/` |
| §8.2 Results CSV | `lib/csv.js` (`RESULT_COLUMNS`, `resultToRow`), `lib/result.js` |
| §8.3 Screenshots | `lib/screenshots.js`, `store-checker.js`, `native-host/` |
| §9 Run control and persistence | `run-engine.js`, `lib/storage.js`, `src/popup/` |
| §10 Settings | `DEFAULT_SETTINGS`, `src/options/` |
| §11 Technical (MV3, permissions, one config file) | `manifest.json`, `config/detection-rules.js` |
| §13 Acceptance test | README "Pilot status"; fixtures cover the classification rules |
| §14 Milestones M1–M3 | All present in v0.1.1 |
