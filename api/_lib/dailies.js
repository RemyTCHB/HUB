// The meeting bots' running lists (the "dailies"): DISPO DAILY (owner 2026-11-30) and TC DAILY (2026-12-16, an exact
// copy for the TC meetings). Each Grok bot sends its meeting's action items to its own address with its own key; the
// hub keeps one task per item in that department owner's list, with its own task ids, link records (hubsync/) and
// changes collection, so the two never mix. The page keeps the same list (app/app.dc.html DAILIES).
//   key        the kind, as in ?daily=<key> (vercel.json rewrites /api/tc-daily/<action> to it)
//   APP        the task's source and tag: "Added by <APP>"
//   EXT        ext.app on each task, and app on its hubsync record
//   word       the meeting's name in notes ("Added from the <word> meeting on …")
//   dept       who works the list: everyone whose Sees has this department (with or without Dept View)
//   idPrefix   the task id: <idPrefix><12 hex of Grok's id>, in <owner>'s list
//   link       hubsync/<link><Grok's id>
//   changes    the collection of changes for the bot's "changes" call (server only)
//   secret     the Vercel setting holding the bot's key (each key opens only its own daily)
//   owner      the Vercel setting naming whose list the items live in, and its default
const KINDS = {
  dispo: { key: 'dispo', APP: 'DISPO DAILY', EXT: 'dispo-daily', word: 'DISPO', dept: 'DISPO', idPrefix: 'dd-', link: 'dispo-daily-',
    changes: 'dispoDailyChanges', secret: 'DISPO_DAILY_SECRET', owner: 'HUB_DISPO_DAILY_OWNER', ownerDefault: 'carlos@totalchb.com', path: '/api/dispo-daily' },
  tc: { key: 'tc', APP: 'TC DAILY', EXT: 'tc-daily', word: 'TC', dept: 'TC', idPrefix: 'tcd-', link: 'tc-daily-',
    changes: 'tcDailyChanges', secret: 'TC_DAILY_SECRET', owner: 'HUB_TC_DAILY_OWNER', ownerDefault: 'monz@totalchb.com', path: '/api/tc-daily' },
};
const LIST = Object.values(KINDS);
const BY_APP = Object.fromEntries(LIST.map(k => [k.APP, k]));
/** The daily a task belongs to (by its source), or null. */
const dailyOf = t => (t && BY_APP[t.source]) || null;
/** Does this person's Sees give them the daily (everyone whose Sees has its department; with no Sees, their own department)? */
const seesDaily = (rec, kind) => { const s = (rec && rec.sees) || []; return s.includes(kind.dept) || (!s.length && (rec || {}).dept === kind.dept); };

module.exports = { KINDS, LIST, BY_APP, dailyOf, seesDaily };
