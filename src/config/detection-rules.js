// ─────────────────────────────────────────────────────────────────────────────
// detection-rules.js — the ONE config file for everything detection-related.
// Extend patterns, app fingerprints and exclusions here; no logic changes needed.
// Everything here must stay JSON-serialisable: the service worker passes RULES
// into the page (chrome.scripting.executeScript args) where page-tools.js
// compiles the pattern strings into case-insensitive RegExps.
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_SETTINGS = {
  maxProductPages: 3,
  pageDelay: [8, 15],        // seconds between page loads
  storeDelay: [20, 30],      // seconds between stores
  widgetTimeout: 10,         // seconds to wait for lazy widgets
  stopEarly: true,           // stop a store after the first confirmed STRONG offer
  captureScreenshots: true,
  recordYmal: true,          // record "You may also like" (secondary)
  autoExportCsv: true        // download the results CSV when a run finishes
};

export const RULES = {
  // Key order = priority when one piece of text matches several types.
  // strength: strong = counts as an offer, secondary = recorded only.
  types: {
    fbt: {
      strength: 'strong',
      patterns: [
        'frequently\\s+(bought|purchased|ordered)\\s+together',
        'bought\\s+together',
        'add\\s+selected\\s+(items?\\s+)?to\\s+cart'
      ]
    },
    pairs_with: {
      strength: 'strong',
      patterns: [
        'pair(s|ed)?\\s+(it\\s+)?with',
        'goes?\\s+(well\\s+)?with',
        'complete\\s+(the|your)\\s+(set|look|routine|stack|kit|regimen|collection)',
        'complementary\\s+products?'
      ]
    },
    customers_also_bought: {
      strength: 'strong',
      patterns: [
        '(customers|people|shoppers)\\s+(who\\s+bought\\s+this\\s+)?also\\s+(bought|purchased)',
        '(customers|people|shoppers)\\s+who\\s+bought\\s+this'
      ]
    },
    byob: {
      strength: 'strong',
      patterns: [
        'build\\s+(your|a)\\s+own\\s+(bundle|box|stack|kit|pack|set)',
        'create\\s+your\\s+own\\s+(bundle|box|stack|kit|pack)',
        'build\\s+a\\s+(bundle|box|stack)',
        'choose\\s+\\d+\\s+(items|products)',
        'add\\s+\\d+\\s+more'
      ]
    },
    mix_match: {
      strength: 'strong',
      patterns: ['mix\\s*(&|&amp;|and|n)\\s*match']
    },
    bogo: {
      strength: 'strong', // only when the free item is a DIFFERENT product
      patterns: ['buy\\s+(one|1),?\\s+get\\s+(one|1)', '\\bbogo\\b']
    },
    bxgy: {
      strength: 'strong', // only when Y is a DIFFERENT product
      patterns: [
        'buy\\s+(\\d+|one|two|three)\\b.{0,40}\\bget\\s+.{0,40}(free|\\d+\\s*%\\s*off|discount)'
      ]
    },
    bundle_widget: {
      strength: 'strong',
      patterns: [
        'buy\\s+this\\s+bundle',
        'bundle\\s+(&|&amp;|and)\\s+save',
        'bundle\\s+deal',
        'save\\s+when\\s+you\\s+bundle'
      ]
    },
    ymal: {
      strength: 'secondary',
      patterns: [
        'you\\s+(may|might|will)\\s+(also\\s+)?(like|love|enjoy)',
        'customers\\s+also\\s+(viewed|love)',
        'related\\s+products?',
        'recommended(\\s+(for\\s+you|products?|items?))?$',
        'more\\s+like\\s+this',
        'similar\\s+products?'
      ]
    }
  },

  // Text that signals same-product quantity / volume / subscription offers (never counts).
  quantityPatterns: [
    'buy\\s+\\d+',
    '\\b\\d+\\s*(for|x)\\s*[$€£]?\\d+',
    'buy\\s+\\d+\\s*(,|and|&)?\\s*save',
    'quantity\\s+(break|discount)s?',
    'volume\\s+discount',
    '\\b\\d+\\s*[- ]?(month|bottle|pack|pcs?|piece)s?\\b',
    'subscribe\\s*(&|and)\\s*save',
    'multi-?pack'
  ],

  // Curated bundles: a store-built set of different products. Found as bundle/stack/kit
  // products in the catalog, or as "Bundle & Save"-style links anywhere on the homepage (menu included).
  bundleHints: {
    productText: ['bundle', '\\bstack\\b', '\\bkit\\b', 'combo', 'build\\s+your\\s+own', 'starter\\s+(pack|set)'],
    linkText: ['bundle', 'build\\s+(your|a)\\s+own', '\\bstacks?\\b', 'mix\\s*(&|and)\\s*match', 'combo'],
    hrefPatterns: ['/collections/[^?#]*(bundle|stack|combo|kit)']
  },

  // App fingerprints. `selectors` locate widget roots, `hints` are substrings searched in
  // the widget/page HTML, `defaultType` is used when the widget has no recognisable heading.
  // An app being present never proves an offer — only what the widget shows counts.
  // (Hints are from earlier investigation: verify on real pages before relying on them.)
  apps: [
    { name: 'Code Black Belt FBT', defaultType: 'fbt', category: 'fbt',
      selectors: ['[class*="cbb-frequently"]', '[class*="cbb-fbt"]', '[id*="cbb-frequently"]', '[class*="frequently-bought"]', '[id*="frequently-bought"]'],
      hints: ['shopify://apps/frequently-bought-together', 'cbb-frequently', 'cbb-fbt'] },
    { name: 'Code Black Belt Also Bought', defaultType: 'customers_also_bought', category: 'fbt',
      selectors: ['[class*="cbb-also-bought"]', '[id*="cbb-also-bought"]'],
      hints: ['shopify://apps/also-bought', 'cbb-also-bought'] },
    { name: 'Booster Apps FBT', defaultType: 'fbt', category: 'fbt',
      selectors: ['[class*="ba-bought-together"]', '[id*="ba-bought-together"]'],
      hints: ['ba-bought-together', 'boosterapps'] },
    { name: 'Selleasy', defaultType: 'bundle_widget', category: 'upsell',
      selectors: ['[class*="lb-upsell"]', '[id*="lb-upsell"]'],
      hints: ['lb-selleasy', 'logbase.io', 'lb-upsell'] },
    { name: 'Rebuy', defaultType: 'ymal', category: 'upsell',
      selectors: ['[class*="rebuy-widget"]', '[data-rebuy-id]'],
      hints: ['rebuyengine.com', 'rebuy-widget'] },
    { name: 'Kaching Bundles', defaultType: 'bundle_widget', category: 'volume', quantityLeaning: true,
      selectors: ['kaching-bundles', '[class*="kaching-bundles"]'],
      hints: ['kaching-bundles'] },
    { name: 'BOGOS', defaultType: 'bogo', category: 'bogo',
      selectors: ['[class*="sca_freegifts"]', '[class*="bogos"]'],
      hints: ['secomapp', 'sca_freegifts', 'bogos'] },
    { name: 'Fast Bundle', defaultType: 'bundle_widget', category: 'bundle',
      selectors: ['[class*="fast-bundle"]', '[class*="fastbundle"]', '[class*="rbr-bundle"]'],
      hints: ['fast-bundle', 'fastbundle', 'rbr-bundle'] },
    { name: 'Bundler', defaultType: 'bundle_widget', category: 'bundle',
      selectors: ['#bundler-target-element', '[class*="bundler-target"]', '[class*="bndlr"]'],
      hints: ['bndlr', 'bundler-target-element', 'nice-team.net'] },
    { name: 'Easy Bundle (Skai Lama)', defaultType: 'bundle_widget', category: 'bundle', selectors: [], hints: ['giftkartcdn', 'skai-lama'] },
    { name: 'Simple Bundles', defaultType: 'bundle_widget', category: 'bundle',
      selectors: ['[class*="simple-bundles"]'], hints: ['simple-bundle'] },   // 'simple-bundle' also matches the 'simple-bundle-2-148' extension folder
    // competitor: false → a native Shopify feature, not a third-party app
    { name: 'Shopify complementary products', defaultType: 'pairs_with', competitor: false,
      selectors: ['complementary-products', '[class*="complementary-products"]'], hints: ['complementary-products'] },
    // Named only — classified by what the widget actually shows.
    { name: 'UFE (Helixo)', defaultType: 'bundle_widget', category: 'bundle', selectors: [], hints: ['helixo', 'ufe-bundle'] },
    { name: 'Vitals', defaultType: 'ymal', category: 'upsell', selectors: [], hints: ['vitals.co'] },
    { name: 'Fether', defaultType: 'bundle_widget', category: 'bundle', selectors: [], hints: ['fether'] },
    { name: 'LimeSpot', defaultType: 'ymal', category: 'upsell', selectors: ['[class*="limespot"]'], hints: ['limespot'] },
    { name: 'PickyStory / Amplify', defaultType: 'bundle_widget', category: 'bundle', selectors: [], hints: ['pickystory', 'amplify-bundle'] },
    { name: 'Appstle Bundles', defaultType: 'bundle_widget', category: 'bundle', selectors: ['[class*="appstle-bundle"]'], hints: ['appstle-bundle', 'appstle_bundle'] },
    // More upsell / bundle / volume-discount apps. UNVERIFIED seeds: confirm on real pages. Anything
    // missing here is still caught by `competitors.nameHints` below when it uses a theme app extension.
    { name: 'Zipify One Click Upsell', defaultType: 'ymal', category: 'upsell', selectors: [], hints: ['zipify'] },
    { name: 'ReConvert', defaultType: 'ymal', category: 'upsell', selectors: [], hints: ['reconvert'] },
    { name: 'AfterSell', defaultType: 'ymal', category: 'upsell', selectors: [], hints: ['aftersell'] },
    { name: 'Candy Rack', defaultType: 'ymal', category: 'upsell', selectors: [], hints: ['candyrack'] },
    { name: 'UpCart', defaultType: 'ymal', category: 'upsell', selectors: [], hints: ['upcart'] },
    { name: 'Monster Cart Upsell', defaultType: 'ymal', category: 'upsell', selectors: [], hints: ['monstercart'] },
    { name: 'Bold Bundles / Upsell', defaultType: 'bundle_widget', category: 'bundle', selectors: [], hints: ['bold-bundles', 'bold-upsell'] },
    { name: 'Discount Ninja', defaultType: 'bundle_widget', category: 'volume', quantityLeaning: true, selectors: [], hints: ['discountninja'] }
  ],

  // Competitor detection: ANY app that lets a merchant sell products together or discount by
  // quantity (FBT, bundles, BOGO, volume tiers, upsell/recommendation engines) competes with us.
  // Three kinds of evidence, strongest first:
  //   widget      – the app's widget is visible on the page
  //   installed   – the app's script/markup is on the page but nothing is visible there
  //   name_match  – an unknown theme-app-extension whose folder name sounds like a bundle/upsell app
  competitors: {
    nameHints: ['bundle', 'up-?sell', 'cross-?sell', 'bought-together', 'frequently', 'bogo', 'volume', 'quantity', 'tiered', 'mix-?match', 'also-bought', 'recommend', 'bxgy', 'free-?gift', 'combo'],
    // Theme-app-extension folders that are clearly NOT competitors (reviews, email, loyalty, chat…),
    // so "other apps seen" stays readable.
    ignore: ['klaviyo', 'yotpo', 'judge-?me', 'loox', 'stamped', 'okendo', 'rivo', 'smile', 'privy', 'omnisend', 'postscript',
             'attentive', 'gorgias', 'tidio', 'recharge', 'shopify-?(forms|chat|inbox)', 'shop-?pay', 'google', 'facebook',
             'tiktok', 'pinterest', 'snap', 'trustpilot', 'review', 'loyalty', 'reward', 'subscription', 'cookie', 'consent',
             'push-?owl', 'push-?notif', 'sms', 'sezzle', 'afterpay', 'klarna', 'affirm', 'wishlist', 'translat', 'currency',
             'age-?verif', 'chat', 'pixel', 'analytics', 'tag-?manager', 'instagram', 'gdpr', 'accessib']
  },

  // Containers whose content never counts (nav, footer, recently viewed, cart drawer…).
  excludeContainers: [
    'header', 'footer', 'nav', '[role="navigation"]',
    '#shopify-section-header', '#shopify-section-footer',
    '[class*="recently-viewed"]', '[class*="recent-viewed"]', '[class*="recently_viewed"]',
    'cart-drawer', '[id*="cart-drawer"]', '[class*="cart-drawer"]', '[class*="mini-cart"]',
    '[class*="product-description"]', '[class*="product__description"]'
  ],

  // Which product pages to visit. Matched against the product TITLE and TYPE only (tags are too noisy).
  // pickProducts() tries the strictest level first and relaxes only if nothing is left, so a store
  // is never reported as having "no product pages" while any product page exists.
  productFilter: {
    alwaysExclude: ['gift\\s*card', 'e-?gift', 'shipping\\s+protection', 'insurance', 'package\\s+protection'],
    merchOrSample: [
      'sample', 'trial\\s+size', 'sachet',
      'shaker', 't-?shirt', '\\btee\\b', 'hoodie', 'apparel', '\\btank\\b', 'shorts', 'beanie',
      '\\bhat\\b', '\\bcap\\b', 'gym\\s+bag', 'towel', 'merch', 'sticker', 'sweatshirt',
      'socks?', 'slippers?', 'tote', 'mug', 'tumbler', 'keychain', 'backpack', 'blanket', 'lanyard', 'joggers', 'sweatpants'
    ],
    bundleText: ['bundle', '\\bkit\\b', '\\bstack\\b', 'combo', 'variety\\s+pack', 'multi-?pack'],
    excludeTypes: ['gift card', 'gift cards', 'merch', 'apparel', 'accessories', 'accessory', 'sample', 'samples']
  },

  // YMAL: words ignored when comparing titles to decide "same kind" vs "different kind".
  titleStopwords: [
    'with', 'from', 'pack', 'powder', 'vanilla', 'chocolate', 'strawberry', 'unflavoured', 'unflavored',
    'large', 'small', 'mini', 'travel', 'refill', 'size', 'bottle', 'tub', 'bag', 'the', 'and', 'for'
  ],

  // Page states
  block: {
    titlePatterns: ['just a moment', 'attention required', 'access denied', 'verify you are human', 'too many requests', 'error 1015', 'error 1020'],
    bodyPatterns: ['too many requests', 'verify you are human', 'checking your browser', 'unusual traffic', 'access denied', 'request blocked', '403 forbidden'],
    challengeSelectors: ['#challenge-form', '#cf-challenge-running', '.cf-browser-verification', '[class*="cf-chl"]', '#challenge-error-text', 'iframe[src*="challenges.cloudflare.com"]']
  },
  ageGate: {
    selectors: ['[class*="age-gate"]', '[id*="age-gate"]', '[class*="age-verif"]', '[id*="age-verif"]', '[class*="agegate"]', '[id*="agegate"]'],
    textPatterns: ['are\\s+you\\s+(over\\s+)?(18|21)', 'you\\s+must\\s+be\\s+(over\\s+)?(18|21)', 'verify\\s+your\\s+age', 'confirm\\s+your\\s+age', 'age\\s+verification', 'enter\\s+your\\s+(date\\s+of\\s+birth|birthday)'],
    overlaySelectors: ['[role="dialog"]', '[class*="modal"]', '[class*="popup"]', '[class*="overlay"]']
  },
  popups: {
    containers: ['[role="dialog"]', '[class*="popup"]', '[class*="modal"]', '[class*="cookie"]', '[class*="consent"]', '[class*="newsletter"]', '[id*="cookie"]', '[id*="popup"]', '[id*="newsletter"]'],
    closeSelectors: ['[aria-label="Close" i]', '[aria-label*="close" i]', '[aria-label*="dismiss" i]', 'button[class*="close"]', '[class*="modal__close"]', '[class*="popup-close"]', '[class*="close-button"]'],
    closeTexts: ['^(×|✕|✖|x|close|dismiss|no thanks|no, thanks|decline|reject|reject all|deny|not now|maybe later)$']
  }
};
