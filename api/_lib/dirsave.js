// Team Members saves only what changed (owner 2026-12-21). Save Changes used to overwrite the whole directory with the
// page's copy of it, so a copy that never came from the server (a fresh browser or preview link offline: the built-in
// starter list) wiped people and photos. Now the page compares its draft with the directory as the server last sent it
// and writes only the people added or changed, and removes only the ones taken out. The page keeps an identical copy
// between the DIR-SAVE markers; tests/dirsave.test.js checks they match.
// DIR-SAVE-START
const dsNorm = v => (v && typeof v === 'object' ? (Array.isArray(v) ? v.map(dsNorm)
  : Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, dsNorm(v[k])]))) : v);
const dsSame = (a, b) => JSON.stringify(dsNorm(a)) === JSON.stringify(dsNorm(b));
// base: { key: record } as the server sent it; next: the draft. set: added or changed records, del: keys taken out.
const dsChanges = (base, next) => { base = base || {}; next = next || {}; const set = {}, del = [];
  Object.keys(next).forEach(k => { if (!Object.prototype.hasOwnProperty.call(base, k) || !dsSame(base[k], next[k])) set[k] = next[k]; });
  Object.keys(base).forEach(k => { if (!Object.prototype.hasOwnProperty.call(next, k)) del.push(k); });
  return { set, del, any: Object.keys(set).length > 0 || del.length > 0 }; };
// DIR-SAVE-END
module.exports = { dsSame, dsChanges };
