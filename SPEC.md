# SPEC — saga-sb-pagechecker

A Chrome extension that checks Shopify stores' **real product pages** and reports whether each store **currently shows a multi-product offer** to shoppers, with proof.

---

## 1. Background (why this exists)

- **Saga StackBuilder** is a Shopify app that builds **stacks**: an **anchor product + different products** bought together (e.g. Protein → + Creatine + Pre-workout).
- The best prospects are stores that **already show product-combination offers** on their product pages, because they already believe in selling products together.
- A separate tool (`saga-sb-storefindr`) finds and filters candidate stores, but it **cannot see product pages**: Shopify's protection blocks scripted requests, and most offer widgets are drawn by JavaScript after the page loads.
- This extension fills that gap. It runs in the user's real Chrome, so pages load exactly as a shopper sees them.

---

## 2. The job (one sentence)

Given a list of store domains, open a few real product pages per store and report whether the store **shows a multi-product offer today**, with evidence and a screenshot.

---

## 3. What counts (the core rule)

A **multi-product offer** = the page offers **different products** together with the product being viewed (the anchor).

### ✅ Counts (STRONG)
| Type key | Typical on-page text / form |
|---|---|
| `fbt` | "Frequently Bought Together", "Frequently Purchased Together", checkboxes + "Add selected to cart" |
| `pairs_with` | "Pair it with", "Pairs well with", "Goes well with", "Complete the set", "Complete your routine/stack" |
| `customers_also_bought` | "Customers also bought", "People also bought" |
| `byob` | "Build your own bundle/box/stack", "Choose X items", "Add N more", mix & match builders |
| `mix_match` | "Mix & Match" with different products |
| `bxgy` | "Buy X, get Y free/discounted" where **Y is a different product** |
| `bogo` | Buy one get one **only when the free item is a different product** |
| `bundle_widget` | An on-page widget offering this product **plus other different products** as a set (e.g. "Buy this bundle", "Total price … You save") |

### ➖ Secondary (record, but mark as secondary)
| Type key | Rule |
|---|---|
| `ymal` | "You may also like", "Related products", "Recommended". Count as **complementary** only if most shown products are a **different kind** of product from the anchor (e.g. protein → creatine). If they're the same kind (vanilla protein → chocolate protein), mark `ymal_alternatives` (does **not** count). |

### ❌ Does NOT count
- Quantity breaks / volume tiers of the **same** product ("Buy 2 save 10%", "1/2/3 bottles", "3-month supply")
- Multipacks of the same product
- Same-product BOGO
- Subscriptions ("Subscribe & save")
- "Recently viewed"
- Variant/flavour/size pickers
- Generic footer/menu links

**Different product** = a different Shopify product (different product handle/ID), not just a variant, flavour or size of the anchor.

---

## 4. Input

A CSV file with **one required column**:

```
domain
evassupplements.com
mysupplementstore.com.au
```

- Accept with or without `https://`, `www.`, trailing `/`. Normalise to a bare domain.
- Ignore blank lines and duplicates.
- The extension decides **itself** which pages to visit. No product URLs are given.

---

## 5. Per-store workflow

1. **Check it's a reachable Shopify store**
   - Open the store's homepage in the working tab.
   - Detect Shopify (e.g. `window.Shopify`, `cdn.shopify.com` assets). If not Shopify → `status = not_shopify`, next store.
   - Detect password page / closed store → `status = store_closed`.
2. **Find product pages (on its own)**
   - Preferred: from within the store's tab, fetch `/products.json?limit=250` (same origin, so it uses the browser's normal session).
   - Fallback: collect `/products/<handle>` links from the homepage and `/collections/all`.
   - Pick **up to 3** products: available (in stock), regular single products. Skip gift cards, samples, bundles/kits, merch (shakers, apparel) and $0 items. Prefer the store's main products (e.g. first ones listed, highest-priced among typical items).
   - None found → `status = no_product_pages`.
3. **Open each product page**
   - Wait for page load, then **scroll slowly to the bottom** to trigger lazy-loaded widgets.
   - Wait up to ~10 s for widgets (watch DOM changes; stop early when the page is stable).
   - Close cookie/newsletter pop-ups only by a clear "close"/"✕"/"decline" button. **Never** submit forms, log in, enter data, or click "add to cart"/checkout.
4. **Detect offers** (section 6).
5. **Capture evidence** for each offer found: type, widget title text, products shown (titles + URLs), app guess, and a **screenshot of the widget** (cropped).
6. **Stop early** once a STRONG offer is confirmed on one page (setting; default on). Otherwise check all picked pages.
7. Record the store result (section 8), wait, and move to the next store.

---

## 6. Detection

Use **both** layers. Text alone is not enough; the widget must show different products.

### 6.1 Text layer
- Find visible headings/labels matching the patterns in section 3 (case-insensitive, multiple languages optional later).
- Find the **container** around that heading and the **product cards/links** inside it.

### 6.2 App fingerprint layer (hints, verify during development)
Known from earlier investigation. Use to name the app and to locate widgets; **confirm on real pages before relying on them**.

| App | Hints |
|---|---|
| Code Black Belt — Frequently Bought Together | app block `shopify://apps/frequently-bought-together/...`; renamed titles are common (e.g. "Pair It With" on livbody.com) |
| Code Black Belt — Also Bought | `shopify://apps/also-bought/...` |
| Booster Apps FBT | `ba-bought-together` markup ("Frequently Purchased Together" on mysupplementstore.com.au) |
| Selleasy | `lb-upsell`, `lb-selleasy.js`, `logbase.io` |
| Rebuy | `rebuy-widget`, `rebuyengine.com` |
| Kaching Bundles | `kaching-bundles` (mostly quantity breaks; can also do BXGY / mix & match → check content) |
| BOGOS | `secomapp`, `sca_freegifts`, `bogos` (check the gift is a different product) |
| Fast Bundle | `fast-bundle`, `fastbundle`, `rbr-bundle` |
| Bundler | `bndlr`, `bundler-target-element`, `nice-team.net` |
| Easy Bundle (Skai Lama) | `giftkartcdn`, `skai` |
| Simple Bundles | `simple-bundles` |
| Shopify native complementary products | `complementary-products` element / "Pairs well with" section |
| UFE (Helixo), Vitals, Fether, LimeSpot, PickyStory/Amplify, Appstle Bundles | name if seen; classify by what the widget actually shows |

An app being present **does not** prove an offer. Only what the page shows counts.

### 6.3 Classification rules
For each candidate widget:
1. Collect the products shown (handles/titles).
2. Remove the anchor product and its variants.
3. If **≥1 different product** remains and the widget is an offer (section 3 ✅) → STRONG offer of that type.
4. If all shown items are the same product (quantity tiers, multipacks) → `quantity_only` (doesn't count).
5. For `ymal`: compare the shown products' type (product_type/tags/title keywords from `/products.json`) with the anchor's → complementary or alternatives.
6. **Confidence**: `confirmed` (widget + different products seen) / `likely` (offer text or app seen but products couldn't be read) / `none`.

---

## 7. Pacing, safety and blocks

- **One store at a time**, one working tab.
- Defaults (configurable): 8–15 s between product pages, 20–30 s between stores, max 3 product pages per store.
- Use a **dedicated window** whose working tab is active, so widgets render normally and screenshots work (`chrome.tabs.captureVisibleTab` needs a visible active tab). The user can keep working in other windows.
- **Block / captcha detection** (Cloudflare "Just a moment…", `cf-chl` challenge, hCaptcha/reCAPTCHA, HTTP 403/429 pages, Shopify "too many requests"):
  - **Pause the whole run**, show a Chrome notification, mark the store `status = blocked` or `captcha`.
  - The user can **Resume** or **Skip**.
  - **Never** try to solve or bypass captchas or blocks.
- Age gates: don't click through. Mark `status = age_gate`.
- Never log in, never submit forms, never add to cart, never start checkout, never change store data.
- All data stays on the user's machine. **No external servers, no analytics.**

---

## 8. Output

### 8.1 Report page (inside the extension)
- Run summary: stores checked, ✅ offer found, ❌ none, blocked/errors.
- One row per store: ✅/❌, offer types, widget title, example (anchor → shown products), app, status.
- Expand a row to see evidence per page and **screenshot thumbnails** (click to enlarge).
- Filters: offer found / not found / blocked.

### 8.2 Results CSV (`pagecheck_results_<YYYY-MM-DD_HHMM>.csv`)

| Column | Example |
|---|---|
| `domain` | evassupplements.com |
| `checked_at` | 2026-11-29 14:05 (local time) |
| `status` | done / blocked / captcha / age_gate / store_closed / not_shopify / no_product_pages / error |
| `offer_found` | YES / NO (YES only for a STRONG, confirmed offer) |
| `offer_types` | `fbt\|pairs_with\|byob…` (pipe-separated keys from section 3) |
| `confidence` | confirmed / likely / none |
| `widget_title` | "Frequently Bought Together" |
| `different_products` | yes / no |
| `example` | Isolyft Protein → Creatine + Pre-workout |
| `app_detected` | Code Black Belt FBT |
| `pages_checked` | product URLs opened, pipe-separated |
| `screenshots` | screenshot file names, pipe-separated |
| `notes` | anything odd (e.g. "only quantity breaks seen", "ymal shows alternatives") |

### 8.3 Screenshots
- Saved via `chrome.downloads` to `Downloads/pagechecker/<run-id>/<domain>_<n>.png`.
- Cropped to the widget (with a little margin), PNG.

---

## 9. Run control

- **Load CSV** → preview the domain list → **Start**.
- **Pause / Resume / Stop / Skip store**.
- Progress bar and current store/page shown in the popup.
- Run state saved (`chrome.storage.local` / IndexedDB), so a run **survives a browser restart** and resumes where it stopped.
- Keep past runs viewable; allow deleting a run.

---

## 10. Settings

| Setting | Default |
|---|---|
| Max product pages per store | 3 |
| Delay between pages | 8–15 s |
| Delay between stores | 20–30 s |
| Widget wait timeout | 10 s |
| Stop early on first confirmed offer | on |
| Capture screenshots | on |
| Record YMAL (secondary) | on |

---

## 11. Technical

- Chrome extension, **Manifest V3**.
- Language: TypeScript (or plain JS), bundled with a simple build (e.g. Vite). No backend.
- Parts: service worker (run queue, tabs, pacing), content script (page reading, detection, scrolling), popup (controls/progress), report page (results, export), options page (settings).
- Permissions: `tabs`, `scripting`, `storage`, `downloads`, `notifications`; host access to store sites (request broad host permission or optional per-run permission, explain to the user).
- Detection rules (text patterns, app hints, exclusions) kept in **one config file**, so they're easy to extend without touching logic.

---

## 12. Out of scope (v1)

- Finding new stores (discovery)
- Store size / revenue
- Contact details (emails, socials, founders)
- Adding to cart / cart-drawer offers (possible v2, behind a setting, with cart cleanup)
- Non-Shopify platforms
- Solving or bypassing captchas/blocks

---

## 13. Acceptance test (pilot of 10)

Known answers (checked by eye):

| Store | Expected |
|---|---|
| evassupplements.com | ✅ `fbt` (Frequently Bought Together) |
| mysupplementstore.com.au | ✅ `fbt` ("Frequently Purchased Together", Booster Apps) |
| livbody.com | ✅ `pairs_with` ("Pair It With", Code Black Belt FBT renamed) |
| gainful.com | ❌ no on-page multi-product offer |
| organika.com | ❌ no on-page multi-product offer seen by eye |

Plus 5 unknown stores chosen by the user.

**Pass criteria:**
- All 5 known answers correct.
- Every ✅ has a widget title, ≥1 different product, and a screenshot.
- No quantity-break, subscription or same-product widget is reported as ✅.
- Any block/captcha pauses the run and is reported, never bypassed.
- Results CSV matches section 8.2 exactly.

---

## 14. Milestones

1. **M1:** load CSV → find product pages → open them → text-layer detection → basic report.
2. **M2:** app fingerprints → different-product check → YMAL complementary vs alternatives → screenshots.
3. **M3:** pacing, block/captcha pause, resume after restart, settings, CSV export → run the pilot.
