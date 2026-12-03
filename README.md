# Saga PageChecker

A Chrome extension that finds **stores whose products can be stacked together**. It opens a few real product pages of each Shopify store and reports, with proof, whether the store shows different products together: offer widgets, curated bundles, or related-product sections.

It runs in your own browser, so pages load exactly as a shopper sees them (scripts, lazy widgets and Shopify's bot protection included).

- How the code is built: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Original v1 spec: [SPEC.md](SPEC.md). Where this README differs from it, **this README wins** (see "Changes from the spec" in the architecture doc).

---

## The big idea

Saga StackBuilder sells **stacks**: an anchor product plus different products bought together. The best prospects are stores that already sell products together. So the question per store is:

> **Can different products of this store be stacked together?**

The answer is the **`stack_worthy`** column (YES / NO), with the reasons in **`stack_signals`**.

| Signal | Means |
|---|---|
| `widget` | A product page shows an offer widget with **different products**: Frequently Bought Together, "Pair it with", "Customers also bought", build-your-own, mix & match, BXGY/BOGO with a different free product, bundle widgets |
| `curated_bundle` | The store sells a bundle/stack/kit product, or links to one ("Buy in Bundle & Save"), even if no app draws it |
| `related_products` | A "You may also like/love" or "Related products" section shows products of a **different kind** from the page's product (protein → creatine) |

**Any one signal makes a store stack-worthy.** An app is not required: a store that built its bundles by hand counts just as much.

**Does not count:** quantity breaks and multipacks of the same product, same-product BOGO, subscriptions, "recently viewed", flavour/size variants, and related products that are only alternatives of the same kind (vanilla vs chocolate of one protein).

A second, stricter column, **`offer_found`**, stays YES only for a real offer **widget** with confirmed different products. Use `stack_worthy` to shortlist and `offer_found` to see who already runs a true offer widget.

---

## Quickstart

**Requirements:** a Chromium browser with Manifest V3 support (Chrome 110+, Brave, Edge, Vivaldi). Node 18+ only to run tests; Python 3 only for the optional output helper.

1. Open `chrome://extensions`, switch on **Developer mode**.
2. Click **Load unpacked** and pick this folder (the one containing `manifest.json`).
3. Pin the extension, click its icon, then **Start a new run** to open the dashboard.
4. Upload a CSV (or paste domains), check the preview, press **Start run**.
5. A separate browser window opens and works through the stores. **Leave it open.** You can keep working in other windows.
6. Follow progress in the popup or dashboard. Results appear as each store finishes.
7. *(Recommended)* Set up the output helper below so results land in this project's `output/` folder automatically.

There is no build step: the extension is plain JavaScript (ES modules).

### Input CSV

One required column named `domain`:

```csv
domain
evassupplements.com
https://www.mysupplementstore.com.au/
```

`https://`, `www.`, paths and trailing `/` are stripped. Blank lines and duplicates are ignored. A file without a header is read as one domain per line. You never give product URLs; the extension picks pages itself. Pasting a single domain in the box works too, which is handy for testing.

---

## What you get

| Output | Where |
|---|---|
| Dashboard: summary, filters (All / Stack-worthy / Not stack-worthy / Blocked or failed), one row per store, expandable evidence with screenshots and curated bundles | The extension's dashboard |
| Results CSV `pagecheck_results_<YYYY-MM-DD_HHMM>.csv` (18 columns, below) | `output/` (with the helper), or a Save dialog without it |
| Widget screenshots `<YYYY-MM-DD_HHMM>_<domain>_<n>.png` | Kept inside the extension (dashboard thumbnails); copied to `output/screenshots/` with the helper |

**CSV columns:** `domain`, `checked_at`, `status`, `offer_found`, `stack_worthy`, `stack_signals`, `offer_types`, `confidence`, `widget_title`, `different_products`, `example`, `app_detected`, `competitor_apps`, `competitor_proof`, `other_apps_seen`, `pages_checked`, `screenshots`, `notes`.

- `status`: `done`, `blocked`, `captcha`, `age_gate`, `store_closed`, `not_shopify`, `no_product_pages`, `error`.
- `confidence`: `confirmed` (widget or related products seen with different products), `likely` (offer text or app seen but products unreadable), `none`.
- `app_detected` names the app behind a real offer only. Apps seen on a page are listed in the `competitor_apps` / `other_apps_seen` columns, because an installed app proves nothing.
- `competitor_apps`, `competitor_proof`, `other_apps_seen`: see "Competitor apps" below.
- `notes` explains oddities: "only quantity breaks seen", "ymal shows alternatives", "curated bundle seen: …", and which product pages were checked under relaxed rules.

In the dashboard, **Save results** writes the CSV and all screenshots of the selected run (old runs included) into `output/` when the helper is installed. Without the helper it opens a normal Save dialog for the CSV. Open a store row and click a screenshot to enlarge it; **Save image** saves that one picture.

---

## Output helper (saves into `output/` automatically)

Browsers don't let extensions write into arbitrary folders, so a tiny Python script in `native-host/` does it. Chrome starts it only when the extension saves a file. With it installed:

- each screenshot is copied to `output/screenshots/` as it is captured;
- the results CSV is rewritten in `output/` after every store, and again when the run finishes or is stopped, so even an interrupted run has its CSV;
- the dashboard's **Save results** button copies any past run.

**Install (Linux, once):**

1. On `chrome://extensions` (or `brave://extensions`) copy the extension's **ID**, a 32-letter code.
2. From the project folder run:
   ```bash
   python3 native-host/install.py PASTE_THE_ID_HERE
   ```
   It registers the helper for every supported browser profile it finds (Chrome, Chromium, Brave, Edge, Vivaldi) and prints where files will be saved.
3. Reload the extension. The dashboard shows "Results and screenshots are also saved automatically to …/output" when the helper is connected.

Notes:

- The helper only writes plain file names into `output/` and `output/screenshots/`. It refuses anything else, has no network access, and does nothing until the extension asks.
- The extension **ID depends on the folder it was loaded from**. If you load it from another path, run the installer again with the new ID.
- Snap and Flatpak browsers cannot launch the helper.
- If the helper isn't installed, nothing breaks: files stay inside the extension, and the dashboard says "Output helper not connected".
- Add `output/` to `.gitignore` if you use git.

---

## Controls

| Control | Effect |
|---|---|
| **Pause / Resume** | Pause stops after the current step. Resume restarts the paused store from its first page. |
| **Skip store** | Records the store as skipped (or as blocked/captcha, if that's why you were paused) and moves on. |
| **Stop** | Ends the run. Finished stores keep their results. |

Runs are saved after every store. If the browser or the extension's background worker restarts mid-run, the run resumes with the next unfinished store. Only one run can be active at a time.

### If a store blocks you

A Cloudflare challenge, captcha, 403/429 page or "too many requests" **pauses the whole run** and sends a notification. The store is marked `blocked` or `captcha`. You can solve a captcha yourself in the PageChecker window and press **Resume**, or press **Skip store**. The extension never solves or bypasses captchas, logs in, submits forms, adds to cart or starts checkout. Age gates are never clicked through; the store is marked `age_gate`.

---

## How pages are chosen

For each store the extension reads its product list (`/products.json`), or, if that's unavailable, product links on the homepage and `/collections/all`, and finally the product sitemap. It visits up to 3 pages, preferring the store's main products. If a store has no regular in-stock products, the rules relax step by step (bundle/kit pages, then merch/samples, then out-of-stock or $0 pages), and `notes` says which was used. Gift cards and shipping protection are never visited. A store is reported as `no_product_pages` only when no product URL can be found at all.

---

## Competitor apps

Any app that lets a merchant sell products together or discount by quantity competes with Saga StackBuilder: FBT, bundle builders, BOGO, volume/quantity tiers, and upsell or recommendation engines (Rebuy, Simple Bundles, Kaching, …). For every store the extension records which of them it runs, from the homepage and every product page it visits:

| Column | Meaning |
|---|---|
| `competitor_apps` | App names, `\|`-separated |
| `competitor_proof` | `App:proof` pairs. **`widget`** = the app's widget is visible on a page; **`installed`** = its script or markup is on the page but nothing visible on the pages checked; **`name_match`** = an app the config doesn't know, whose Shopify theme-extension folder name sounds like a bundle/upsell/volume-discount app |
| `other_apps_seen` | Other theme-extension apps found (reviews, email and loyalty apps are filtered out), so you can spot new competitors and add them to the config |

The clues are the ones you'd look for by hand: widget class names (`rebuy-widget-content`), script addresses (`cdn.shopify.com/extensions/<id>/simple-bundle-2-148/…`) and app domains. Known apps and their clues live in `RULES.apps` (`category`: `fbt`, `bundle`, `volume`, `bogo`, `upsell`); the name heuristics and the ignore list live in `RULES.competitors`, both in `src/config/detection-rules.js`. The starting list is **unverified**, so check it against real pages. Apps that only act in the cart drawer or at checkout can't be seen, because the extension never adds to cart. In the dashboard, competitor apps show as chips on each row (amber = widget visible), with details in the expanded row.

---

## Settings

Popup → **Settings**. A run keeps the settings it started with.

| Setting | Default |
|---|---|
| Max product pages per store | 3 |
| Delay between pages | 8–15 s |
| Delay between stores | 20–30 s |
| Widget wait timeout | 10 s |
| Stop a store after the first confirmed offer | on |
| Capture widget screenshots | on |
| Record "You may also like" widgets | on (turning it off also removes the `related_products` signal) |

For quick tests, lower the page delay to a few seconds. Put it back for real batches, because short delays make blocks more likely.

---

## Permissions (and why)

| Permission | Used for |
|---|---|
| `tabs`, `scripting` | Opening the working tab and running the page reader inside store pages |
| Host access `<all_urls>` | Reading whichever stores are in your CSV. The literal `<all_urls>` is required: Chrome's screenshot call rejects `https://*/*` alone |
| `storage`, `unlimitedStorage` | Saving runs, settings and screenshots on your machine |
| `downloads` | The fallback Save dialog and **Save image** |
| `notifications` | Telling you when a block/captcha pauses the run, and when a run finishes |
| `nativeMessaging` | Talking to the optional output helper |

All data stays on your machine. There is no backend and no analytics. The only network traffic is visiting the stores you list.

---

## Tips and troubleshooting

- **Screenshots missing, or "screenshot failed" in notes:** Chrome can only capture a visible, active tab. Don't minimise the PageChecker window; keep it partly on screen or on a second monitor. The extension briefly focuses the window if the first capture fails.
- **Widgets not detected on a store you know has one:** the widget may use wording or markup that isn't in the rules yet. Add a pattern or app hint in `src/config/detection-rules.js` (no logic changes needed) and re-run that store.
- **`likely` confidence:** offer text or an app was seen but the products couldn't be read. Check the screenshot or open the page.
- **Stores that redirect to another domain** work: the extension follows the redirect.
- **Old entries on the extension's Errors page** stay until you press **Clear all**. After fixing something, clear them and reload to see only new errors.
- **Reloading the extension mid-run** (during development): the run resumes automatically and the store in flight restarts from scratch. Stored runs and screenshots survive reloads. They are lost only if you remove the extension or load it from a different folder.

---

## Development

```bash
npm install     # only for tests (jsdom)
npm test        # 28 tests: logic, detector on HTML fixtures, competitor apps, output helper
```

After editing code, press the reload icon on the extension's card in `chrome://extensions`.

```
manifest.json            MV3 manifest
src/config/              detection-rules.js  ← all patterns, app hints, exclusions, defaults
src/background/          service worker: run engine, per-store workflow, browser helpers
src/content/             page-tools.js  ← injected into store pages: probe, scroll, detect
src/lib/                 pure helpers, storage, screenshots, output-helper client
src/popup, report, options   UI
native-host/             optional output helper (Python) + installer
output/                  results and screenshots written by the helper (git-ignored)
tests/                   node:test + jsdom fixtures
docs/ARCHITECTURE.md     how it all fits together
```

### Pilot status

The first 10-store pilot matched all five known answers on `offer_found` (evassupplements, mysupplementstore and livbody YES; gainful and organika NO). Since then the goal was widened to `stack_worthy`. Observed so far: evassupplements (`widget`, `curated_bundle`), organika (`curated_bundle`, `related_products`) and 1upnutrition (`curated_bundle`, `related_products`) are stack-worthy. App fingerprints in the config are starting hints, so keep checking results against the real pages. The detector is covered by fixture tests; live results are the real check.

---

## Out of scope (v1)

Store discovery, revenue/size data, contact details, add-to-cart / cart-drawer offers, non-Shopify platforms, solving or bypassing captchas, and the output helper on macOS/Windows.
