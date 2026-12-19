// The owner filter ("All Owners", owner 2026-12-18): pick any number of people (and No Owner); a task shows when ANY
// of them owns it or one of its subtasks. People are grouped by department, and a department's checkbox picks or clears
// everyone in it. Nothing here is stored. The page keeps an identical copy (app/app.dc.html, between the OWNER-FILTER
// markers); tests/ownerfilter.test.js checks that the two match.
// OWNER-FILTER-START
const OF_NONE = '\u0000none';   // "No Owner" (the page's NO_OWNER)
const ofNorm = n => String(n || '').trim();
/** The picked owners as a list, whatever shape the page kept them in ('' or one name before 2026-12-18). */
const ofList = sel => (Array.isArray(sel) ? sel : sel ? [sel] : []).filter(Boolean);
/** Nobody owns it: no owner and no subtasks, or a subtask with no owner. */
const ofNoOwner = t => ((t.subs || []).length ? t.subs.some(s => !ofNorm(s.owner)) : !ofNorm(t.owner));
/** A subtask one of the picked people owns (or nobody, with No Owner picked). */
const ofSubHit = (s, sel) => { const l = ofList(sel); return l.length > 0 && (l.includes(ofNorm(s.owner)) || (l.includes(OF_NONE) && !ofNorm(s.owner))); };
/** A task shows when nothing is picked, or ANY picked person owns it or one of its subtasks. */
const ofMatch = (t, sel) => {
  const l = ofList(sel); if (!l.length) return true;
  return l.includes(ofNorm(t.owner)) || (t.subs || []).some(s => l.includes(ofNorm(s.owner))) || (l.includes(OF_NONE) && ofNoOwner(t));
};
/** The subtasks that count for the "done" header under the filter: all of them on a task a picked person owns,
 *  else only the picked people's own. */
const ofSubsFor = (t, sel) => { const l = ofList(sel); return !l.length || l.includes(ofNorm(t.owner)) ? (t.subs || []) : (t.subs || []).filter(s => ofSubHit(s, l)); };
/** Pick or unpick one person (or No Owner). */
const ofToggle = (sel, v) => { const l = ofList(sel); return l.includes(v) ? l.filter(x => x !== v) : [...l, v]; };
/** A department's checkbox: picks everyone in it, or clears them all when they're all picked already. */
const ofToggleGroup = (sel, names) => { const l = ofList(sel), all = names.length > 0 && names.every(n => l.includes(n));
  return all ? l.filter(x => !names.includes(x)) : [...l, ...names.filter(n => !l.includes(n))]; };
/** A department's checkbox state: 'all', 'some' or 'none'. */
const ofGroupState = (sel, names) => { const l = ofList(sel), n = names.filter(x => l.includes(x)).length; return !n ? 'none' : n === names.length ? 'all' : 'some'; };
/** The button: "All Owners", one name, "TC (4)" when exactly one whole department is picked, else "3 owners".
 *  groups: [[label, names], ...] as the menu shows them. */
const ofLabel = (sel, groups) => {
  const l = ofList(sel); if (!l.length) return 'All Owners';
  if (l.length === 1) return l[0] === OF_NONE ? 'No Owner' : l[0];
  const g = (groups || []).find(([, names]) => names.length === l.length && names.every(n => l.includes(n)));
  return g ? g[0] + ' (' + l.length + ')' : l.length + ' owners';
};
// OWNER-FILTER-END

module.exports = { OF_NONE, ofList, ofNoOwner, ofSubHit, ofMatch, ofSubsFor, ofToggle, ofToggleGroup, ofGroupState, ofLabel };
