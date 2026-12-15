// DISPO DAILY address groups (owner 2026-12-15): items are grouped by property at display time, from their titles
// ("(Address) - (task)"). Nothing here is stored and no title is ever changed: every key is worked out again each time.
// The page keeps an identical copy (app/app.dc.html, between the DD-ADDRESS markers); tests/ddaddress.test.js checks
// that the two match.
// DD-ADDRESS-START
const DD_SUFFIX = { street: 'st', st: 'st', str: 'st', avenue: 'ave', ave: 'ave', av: 'ave', road: 'rd', rd: 'rd', drive: 'dr', dr: 'dr',
  way: 'way', wy: 'way', lane: 'ln', ln: 'ln', court: 'ct', ct: 'ct', boulevard: 'blvd', blvd: 'blvd', place: 'pl', pl: 'pl',
  circle: 'cir', cir: 'cir', terrace: 'ter', ter: 'ter', parkway: 'pkwy', pkwy: 'pkwy', highway: 'hwy', hwy: 'hwy', trail: 'trl', trl: 'trl',
  square: 'sq', sq: 'sq', loop: 'loop', run: 'run', pike: 'pike', alley: 'aly', aly: 'aly', point: 'pt', pt: 'pt', crossing: 'xing', xing: 'xing' };
// Street types that end the street when more words follow without a comma ("123 Main Street Springfield IL").
const DD_CUT = new Set(['st', 'ave', 'rd', 'dr', 'way', 'ln', 'ct', 'blvd', 'pl', 'cir', 'ter', 'pkwy', 'hwy']);
const DD_DIR = { north: 'n', n: 'n', south: 's', s: 's', east: 'e', e: 'e', west: 'w', w: 'w',
  northeast: 'ne', ne: 'ne', northwest: 'nw', nw: 'nw', southeast: 'se', se: 'se', southwest: 'sw', sw: 'sw' };
const DD_ORD = { first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th', ninth: '9th', tenth: '10th' };
const DD_STATES = new Set('al ak az ar ca co ct de fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va wa wv wi wy dc'.split(' '));
const DD_SEP = /\s+[-–—]\s+/;   // " - ", " – ", " — " (a hyphen inside a word is not one)
const ddWords = s => String(s || '').toLowerCase().replace(/[.#'’]/g, '').replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter(Boolean);

/** The address part of a title (before the first " - ") and the task part. No separator: no address. */
function ddSplit(title) {
  const t = String(title || '').trim(), m = DD_SEP.exec(t);
  if (!m || m.index === 0) return { address: '', task: t };
  return { address: t.slice(0, m.index).trim(), task: t.slice(m.index + m[0].length).trim() };
}

/**
 * An address as written -> { number, core (street name words), dir, suffix, city, looks (an address for sure), written,
 * score (how complete) }, or null. Only the street is matched; the city (after the first comma, or after the street
 * type when there are no commas) only keeps two towns apart. State and ZIP are dropped.
 */
function ddParse(written) {
  const w = String(written || '').trim(); if (!w) return null;
  const parts = w.split(',').map(s => s.trim()).filter(Boolean);
  let toks = ddWords(parts[0]);
  while (toks.length > 1 && /^\d{5}(\d{4})?$/.test(toks[toks.length - 1])) toks.pop();                       // ZIP
  if (toks.length > 2 && DD_STATES.has(toks[toks.length - 1]) && !DD_SUFFIX[toks[toks.length - 1]]) toks.pop();  // state
  let number = '';
  if (toks.length && /^\d+[a-z]?$/.test(toks[0])) number = toks.shift();
  toks = toks.map(x => DD_ORD[x] || x);
  let city = parts.length > 1 ? ddWords(parts[1]).filter(x => !DD_STATES.has(x) && !/^\d+$/.test(x)).join(' ') : '';
  const cut = toks.findIndex((x, i) => i > 0 && i < toks.length - 1 && DD_CUT.has(DD_SUFFIX[x]));
  if (cut > 0) { if (!city) city = toks.slice(cut + 1).join(' '); toks = toks.slice(0, cut + 1); }
  let dir = '', suffix = '';
  const core = [];
  toks.forEach((x, i) => {
    if (DD_DIR[x] && (i === 0 || i === toks.length - 1) && toks.length > 1) { dir = dir || DD_DIR[x]; return; }   // "NW 5th", "Clark St E"
    if (DD_SUFFIX[x] && i === toks.length - 1 && core.length) { suffix = DD_SUFFIX[x]; return; }                 // the last word only
    core.push(x);
  });
  if (!number && !core.length) return null;
  const looks = !!number || !!suffix || parts.slice(1).some(p => ddWords(p).some(x => DD_STATES.has(x) || /^\d{5}$/.test(x)));
  const score = (number ? 2 : 0) + (core.length ? 2 : 0) + (suffix ? 1 : 0) + (dir ? 1 : 0) + (city ? 1 : 0) + (parts.length > 2 ? 1 : 0);
  return { number, core, dir, suffix, city, looks, written: w, score };
}

function ddLev(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
/** How alike two street names are, 0..1. */
const ddSim = (a, b) => { const x = a.join(' '), y = b.join(' '); return !x || !y ? 0 : 1 - ddLev(x, y) / Math.max(x.length, y.length); };
const DD_FUZZY = 0.85;
// The same street name: equal, or close (both at least 5 letters; short names like "Oak" / "Elm" must match exactly).
const ddSameCore = (a, b) => a.join(' ') === b.join(' ') || (a.join(' ').length >= 5 && b.join(' ').length >= 5 && ddSim(a, b) >= DD_FUZZY);
// A direction, street type or town that both give and that differs: another property (owner 2026-12-15: two towns apart).
const ddClash = (a, b) => (a.dir && b.dir && a.dir !== b.dir) || (a.suffix && b.suffix && a.suffix !== b.suffix) || (a.city && b.city && a.city !== b.city);

/**
 * Group items by property. items: [{ title, ... }] (shown); known: more items (done / cancelled) whose addresses help
 * match bare forms ("446") and pick headings, never returned.
 * Returns [{ key, heading, items, flag: '' | 'ambiguous', candidates, addresses (every way it was written) }] in
 * first-seen order, with General (no address, or text that isn't one) last.
 */
function ddGroup(items, known = []) {
  const groups = [], general = { key: 'general', heading: 'General', items: [], flag: '', candidates: [], addresses: [] };
  const full = [], partial = [];
  for (const x of [...items.map(it => ({ it, show: true })), ...known.map(it => ({ it, show: false }))]) {
    x.a = ddParse(ddSplit(x.it.title).address);
    if (!x.a) { if (x.show) general.items.push(x.it); continue; }
    (x.a.number && x.a.core.length ? full : partial).push(x);
  }
  const best = g => g.members.reduce((b, x) => (x.a.score > b.a.score || (x.a.score === b.a.score && x.a.written.length > b.a.written.length) ? x : b));
  // 1. Full addresses: the same number and street (or a near spelling), nothing that clashes.
  for (const x of full) {
    const g = groups.find(g => g.number === x.a.number && g.members.some(m => m.a.core.length && ddSameCore(m.a.core, x.a.core) && !ddClash(m.a, x.a)));
    if (g) g.members.push(x); else groups.push({ number: x.a.number, members: [x], flag: '', candidates: [] });
  }
  // 2. A bare number or a bare street name joins the one property that has it. More than one: its own group, flagged,
  //    never guessed. None: its own group if it looks like an address, else General (owner 2026-12-15).
  for (const x of partial) {
    const fits = groups.filter(g => g.members.some(m => x.a.number ? m.a.number === x.a.number && (!x.a.core.length || ddSameCore(m.a.core, x.a.core))
      : m.a.core.length && ddSameCore(m.a.core, x.a.core) && !ddClash(m.a, x.a)));
    const fulls = fits.filter(g => g.members.some(m => m.a.number && m.a.core.length));
    const pick = fulls.length === 1 ? fulls[0] : !fulls.length && fits.length === 1 ? fits[0] : null;
    if (pick) { pick.members.push(x); continue; }
    if (fulls.length > 1) { groups.push({ number: x.a.number, members: [x], flag: 'ambiguous', candidates: fulls.map(g => best(g).a.written) }); continue; }
    if (!x.a.looks) { if (x.show) general.items.push(x.it); continue; }
    groups.push({ number: x.a.number, members: [x], flag: '', candidates: [] });
  }
  const out = groups.map(g => { const b = best(g);
    return { key: (b.a.number + ' ' + b.a.core.join(' ') + (b.a.city ? ' ' + b.a.city : '')).trim(), heading: b.a.written,
      items: g.members.filter(m => m.show).map(m => m.it), flag: g.flag, candidates: g.candidates, addresses: [...new Set(g.members.map(m => m.a.written))] }; })
    .filter(g => g.items.length);
  return general.items.length ? [...out, general] : out;
}

/** The DISPO DAILY address search: every word typed (abbreviations unified) starts a word of one of the addresses. */
function ddAddressHit(query, addresses) {
  const norm = w => DD_SUFFIX[w] || DD_DIR[w] || DD_ORD[w] || w;
  const q = ddWords(query).map(norm); if (!q.length) return true;
  return (addresses || []).some(a => { const words = ddWords(a).map(norm); return q.every(x => words.some(w => w.startsWith(x))); });
}
// DD-ADDRESS-END

module.exports = { ddSplit, ddParse, ddGroup, ddSim, ddAddressHit, DD_FUZZY };
