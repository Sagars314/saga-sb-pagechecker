/** Normalise "https://www.Example.com/path?x" → "example.com". Returns null if not a domain. */
export function normaliseDomain(raw) {
  let s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^["']+|["']+$/g, '');
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');   // scheme
  s = s.split(/[\/?#]/)[0];                        // path / query / hash
  s = s.replace(/^www\./, '');
  s = s.replace(/:\d+$/, '');                      // port
  s = s.replace(/\.$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) return null;
  return s;
}
