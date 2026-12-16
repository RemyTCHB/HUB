// DISPO DAILY in the database: saving a meeting's items, applying changes, listing what's open and what changed in the
// hub, for the Grok bot's API (api/dispo-daily.js). Rules: api/_lib/dispodaily.js.
// Owner 2026-12-14: each action item is its own task, personal/<owner>/items/dd-<hash of Grok's id>, in the DISPO
// owner's list (HUB_DISPO_DAILY_OWNER, default carlos@totalchb.com, the DISPO Team Leader), owned by its person, so it
// shows in Team → DISPO → DISPO DAILY and as theirs for whoever it belongs to. (Owner 2026-12-15: the one-time split of
// meetings saved as one task per day is done and switched off, so nothing here deletes anything.) Each item's
// last known state is hubsync/dispo-daily-<id> (task = the task's path); changes for the bot are dispoDailyChanges/ (server only).
// TC DAILY (2026-12-16): the same, for the TC meetings, in the TC owner's list (HUB_TC_DAILY_OWNER, default
// monz@totalchb.com), with its own task ids (tcd-…), link records (hubsync/tc-daily-<id>) and changes (tcDailyChanges/):
// make(kind) gives each daily its own copy (api/_lib/dailies.js); this module itself is DISPO DAILY's, as before.
const { db, personKey } = require('./hub');
const { KINDS } = require('./dailies');
const { forKind } = require('./dispodaily');

function make(K) {
  const DD = forKind(K.key);
  const ownerKey = () => personKey((process.env[K.owner] || K.ownerDefault).toLowerCase());
  const listPath = () => `personal/${ownerKey()}/items`;
  const taskRef = item => db().doc(`${listPath()}/${DD.taskIdOf(item)}`);
  const linkRef = id => db().doc('hubsync/' + K.link + String(id).replace(/[^\w.:@-]/g, '_'));
  const linkFor = (id, path, sub, emailOf) => ({ app: DD.EXT, item: id, task: path, date: (sub.ext && sub.ext.date) || '', last: DD.stateOf(sub, emailOf), removed: false, at: Date.now() });
  // Members as the page keeps them: everyone with part of the task, but not the list's owner or managers.
  const membersOf = (who, t) => who.members(t, ownerKey());
  /** Name / email lookups from the team directory (api/_lib/hub.js team()). */
  const lookups = who => ({
    nameOf: email => { const k = personKey(String(email || '').toLowerCase()); return (who.people[k] && who.people[k].name) || ''; },
    emailOf: name => who.keyOfName(name) || '',
  });
  const iso = ms => (ms ? new Date(ms).toISOString() : null);
  /** An item as the outside side sees it. */
  const view = (id, t, emailOf, x = {}) => { const s = DD.stateOf(t, emailOf);
    return { id, ...x, status: s.status, title: s.title, assignee: s.assignee, due: iso(s.due), addedOn: (t.ext && t.ext.date) || '' }; };
  // A meeting saved the old way: one task per day with subtasks (no item id of its own).
  const isDay = t => t.source === DD.APP && !(t.ext && t.ext.item) && (t.subs || []).length > 0;

  /** Every task of this daily: [{ path, data }]. */
  async function all() {
    const snap = await db().collection(listPath()).where('source', '==', DD.APP).get();
    return snap.docs.map(d => ({ path: d.ref.path, data: d.data() })).filter(x => !isDay(x.data));
  }

  /** Save a meeting's items. Returns { error } or { items, unmatched, counts }. */
  async function saveMeeting(who, date, items, by = DD.APP) {
    const { nameOf, emailOf } = lookups(who), now = Date.now();
    return db().runTransaction(async tx => {
      const refs = items.map(it => taskRef(it.id)), snaps = await tx.getAll(...refs);
      const found = {}; snaps.forEach((s, i) => { if (s.exists) found[items[i].id] = s.data(); });
      const missing = items.find(it => !found[it.id] && !(it.title || '').trim());
      if (missing) return { error: `${missing.id}: a new item needs a title.` };
      const openSnap = await tx.get(db().collection(listPath()).where('source', '==', DD.APP));
      const open = openSnap.docs.map(d => d.data()).filter(t => !isDay(t));
      const r = DD.applyMeeting(found, open, items, { now, date, nameOf, by });
      const counts = { created: 0, updated: 0, unchanged: 0, duplicate: 0 }, out = [];
      r.results.forEach((x, i) => {
        if (x.duplicate) { counts.duplicate++; out.push(view(x.id, x.task, emailOf, { result: 'duplicate', duplicateOf: x.duplicate })); return; }
        const result = x.created ? 'created' : x.changed ? 'updated' : 'unchanged'; counts[result]++;
        if (x.changed) tx.set(refs[i], { ...x.task, members: membersOf(who, x.task) });
        tx.set(linkRef(x.id), linkFor(x.id, refs[i].path, x.task, emailOf));
        out.push(view(x.id, x.task, emailOf, { result }));
      });
      return { items: out, unmatched: r.unmatched, counts };
    });
  }

  /** Change items already in the hub. byOf(item) labels each change. Returns { items, notFound, unmatched }. */
  async function saveUpdates(who, items, byOf) {
    const { nameOf, emailOf } = lookups(who), now = Date.now(), results = [], notFound = [], unmatched = new Set();
    for (const it of items) {
      const l = await linkRef(it.id).get(), path = l.exists && !l.data().removed && String(l.data().task || '').startsWith('personal/') ? l.data().task : taskRef(it.id).path;
      await db().runTransaction(async tx => {
        const ref = db().doc(path), snap = await tx.get(ref);
        if (!snap.exists || snap.data().source !== DD.APP) { notFound.push(it.id); return; }
        const r = DD.applyUpdate(snap.data(), it, { now, nameOf, by: byOf(it) });
        if (r.unmatched) unmatched.add(r.unmatched);
        if (r.changed) tx.set(ref, { ...r.task, members: membersOf(who, r.task) });
        tx.set(linkRef(it.id), linkFor(it.id, path, r.task, emailOf));
        results.push(view(it.id, r.task, emailOf, { result: r.changed ? 'updated' : 'unchanged' }));
      });
    }
    return { items: results, notFound, unmatched: [...unmatched] };
  }

  /** The bot's "changes": record what changed in the hub since the bot last knew, then the changes after `since`. */
  async function changesSince(who, since) {
    const { emailOf } = lookups(who), now = Date.now();
    const [tasks, links] = await Promise.all([all(), db().collection('hubsync').where('app', '==', DD.EXT).get()]);
    const known = Object.fromEntries(links.docs.map(d => [d.data().item, d.data()]));
    const found = DD.diffChanges(tasks.map(t => ({ ...t.data, id: t.path })), known, emailOf, now);
    const col = db().collection(K.changes);
    for (let i = 0; i < found.length; i += 200) {
      const b = db().batch();
      found.slice(i, i + 200).forEach((f, j) => { b.set(linkRef(f.id), { app: DD.EXT, ...f.link, at: now }); b.set(col.doc(), { ...f.change, at: now + i + j }); });
      await b.commit();
    }
    const snap = await col.where('at', '>', since).orderBy('at').limit(500).get();
    return { found: found.length, changes: snap.docs.map(d => { const { at, ...c } = d.data(); return c; }),
      cursor: snap.docs.length ? String(snap.docs[snap.docs.length - 1].data().at) : String(Math.max(since, 0)), more: snap.docs.length === 500 };
  }

  /** Every open item of this daily (what the bot reminds about), by due date then the day it was added. */
  async function openItems(who) {
    const { emailOf } = lookups(who), now = Date.now();
    return (await all()).map(x => x.data).filter(t => DD.statusOf(t) === 'open')
      .map(t => { const v = view(DD.itemIdOf(t), t, emailOf); return { ...v, name: v.assignee ? who.nameOf(v.assignee) : '', overdue: !!(t.due && t.due <= now) }; })
      .sort((a, b) => (Date.parse(a.due) || Infinity) - (Date.parse(b.due) || Infinity) || a.addedOn.localeCompare(b.addedOn));
  }

  /** The bot's 8 PM report for one day (api/_lib/dispodaily.js report): each item with its person, status, due and when it was finished. */
  async function report(who, date) {
    const { emailOf } = lookups(who), now = Date.now();
    const v = t => { const x = view(DD.itemIdOf(t), t, emailOf);
      return { ...x, name: x.assignee ? who.nameOf(x.assignee) : '', overdue: x.status === 'open' && !!(t.due && t.due <= now), doneAt: x.status === 'done' ? iso(t.doneAt) : null }; };
    return DD.report((await all()).map(x => x.data), date, v);
  }

  return { KIND: K, DD, saveMeeting, saveUpdates, changesSince, openItems, report, lookups, linkRef, ownerKey };
}

const made = {};
/** The store for one daily: forKind('dispo') (this module) or forKind('tc'). */
const storeFor = k => made[k] || (made[k] = make(KINDS[k]));

module.exports = { ...storeFor('dispo'), forKind: storeFor };
