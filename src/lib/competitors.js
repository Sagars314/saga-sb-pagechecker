// Merge the per-page app scans of one store into its competitor list (pure: no chrome.*).
// A scan is what page-tools.js scanApps() returns: { apps: [{name, category, proof}], extensions: [{slug, competitor}] }.

const RANK = { widget: 0, installed: 1, name_match: 2 };   // strongest evidence first
const pretty = (slug) => slug.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

export function mergeAppScans(scans = []) {
  const found = new Map();
  const others = new Set();
  for (const scan of scans) {
    if (!scan) continue;
    const seenOnThisPage = new Set();
    const add = (name, category, proof) => {
      const key = name.toLowerCase();
      const cur = found.get(key) || { name, category, proof, pages: 0 };
      if (RANK[proof] < RANK[cur.proof]) cur.proof = proof;      // keep the strongest evidence seen
      if (!seenOnThisPage.has(key)) { cur.pages++; seenOnThisPage.add(key); }
      found.set(key, cur);
    };
    for (const a of scan.apps || []) add(a.name, a.category, a.proof);
    for (const e of scan.extensions || []) {
      if (e.competitor) add(pretty(e.slug), 'other', 'name_match');
      else others.add(e.slug);
    }
  }
  const competitors = [...found.values()].sort((a, b) => RANK[a.proof] - RANK[b.proof] || a.name.localeCompare(b.name));
  return { competitors, otherApps: [...others].sort() };
}
