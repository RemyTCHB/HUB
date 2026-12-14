// DISPO DAILY in the database: saving a meeting's items, applying changes, listing what's open and what changed in the
// hub, for the Grok bot's API (api/dispo-daily.js). Rules: api/_lib/dispodaily.js.
// Owner 2026-12-14: each action item is its own task, personal/<owner>/items/dd-<hash of Grok's id>, in the DISPO
// owner's list (HUB_DISPO_DAILY_OWNER, default carlos@totalchb.com, the DISPO Team Leader), owned by its person, so it
// shows in Team → DISPO → DISPO DAILY and as theirs for whoever it belongs to. Meetings saved before as one task per day
// (in MGMT before 2026-12-03, then in the owner's list) are split into one task per item on the next call. Each item's
// last known state is hubsync/dispo-daily-<id> (task = the task's path); changes for the bot are dispoDailyChanges/ (server only).
const { db, personKey } = require('./hub');
const DD = require('./dispodaily');

const ownerKey = () => personKey((process.env.HUB_DISPO_DAILY_OWNER || 'carlos@totalchb.com').toLowerCase());
const listPath = () => `personal/${ownerKey()}/items`;
const taskRef = item => db().doc(`${listPath()}/${DD.taskIdOf(item)}`);
const linkRef = id => db().doc('hubsync/dispo-daily-' + String(id).replace(/[^\w.:@-]/g, '_'));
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
  return { id, ...x, status: s.status, title: s.title, assignee: s.assignee, due: iso(s.due), urgency: s.urgency, addedOn: (t.ext && t.ext.date) || '' }; };
// A meeting saved the old way: one task per day with subtasks (no item id of its own).
const isDay = t => t.source === DD.APP && !(t.ext && t.ext.item) && (t.subs || []).length > 0;

/** Split meetings saved as one task per day (and any still in MGMT) into one task per item; point their links there. */
async function migrate(who) {
  const { emailOf } = lookups(who);
  const [mgmt, mine] = await Promise.all([db().collection('tasks').where('source', '==', DD.APP).get(), db().collection(listPath()).where('source', '==', DD.APP).get()]);
  const days = [...mgmt.docs, ...mine.docs].filter(d => isDay(d.data()) || d.ref.path.startsWith('tasks/'));
  let split = 0, made = 0;
  for (const d of days) {
    const parts = DD.splitMeeting({ ...d.data(), id: d.id });
    await db().runTransaction(async tx => {
      const refs = parts.map(x => taskRef(x.id)), snaps = refs.length ? await tx.getAll(...refs) : [];
      parts.forEach((x, i) => { if (!snaps[i].exists) { tx.set(refs[i], { ...x.task, members: membersOf(who, x.task) }); made++; } });
      tx.delete(d.ref);
    });
    const keep = new Set(parts.map(x => x.id));
    const links = await db().collection('hubsync').where('task', 'in', [d.id, d.ref.path]).get();
    for (let i = 0; i < links.docs.length; i += 400) {
      const b = db().batch();
      links.docs.slice(i, i + 400).forEach(l => { const item = l.data().item, x = parts.find(p => p.id === item);
        if (x) b.set(l.ref, linkFor(item, taskRef(item).path, x.task, emailOf)); else if (!keep.has(item)) b.update(l.ref, { removed: true }); });
      await b.commit();
    }
    split++;
  }
  if (split) console.log(`dispo-daily: ${split} meeting days split into ${made} tasks`);
  // Notes that only said when DISPO DAILY added the item: the date now shows beside the tag (owner 2026-12-14).
  const gone = new Set(days.map(d => d.ref.path)), dated = mine.docs.filter(d => !gone.has(d.ref.path) && (d.data().notes || []).some(DD.isDateNote));
  for (let i = 0; i < dated.length; i += 400) {
    const b = db().batch(); dated.slice(i, i + 400).forEach(d => b.update(d.ref, { notes: d.data().notes.filter(n => !DD.isDateNote(n)) })); await b.commit();
  }
  if (dated.length) console.log(`dispo-daily: date notes taken out of ${dated.length} tasks`);
  return split;
}

/** Every DISPO DAILY task: [{ path, data }]. */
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
  const col = db().collection('dispoDailyChanges');
  for (let i = 0; i < found.length; i += 200) {
    const b = db().batch();
    found.slice(i, i + 200).forEach((f, j) => { b.set(linkRef(f.id), { app: DD.EXT, ...f.link, at: now }); b.set(col.doc(), { ...f.change, at: now + i + j }); });
    await b.commit();
  }
  const snap = await col.where('at', '>', since).orderBy('at').limit(500).get();
  return { found: found.length, changes: snap.docs.map(d => { const { at, ...c } = d.data(); return c; }),
    cursor: snap.docs.length ? String(snap.docs[snap.docs.length - 1].data().at) : String(Math.max(since, 0)), more: snap.docs.length === 500 };
}

/** Every open DISPO DAILY item (what the bot reminds about), by due date then the day it was added. */
async function openItems(who) {
  const { emailOf } = lookups(who), now = Date.now();
  return (await all()).map(x => x.data).filter(t => DD.statusOf(t) === 'open')
    .map(t => { const v = view(DD.itemIdOf(t), t, emailOf); return { ...v, name: v.assignee ? who.nameOf(v.assignee) : '', overdue: !!(t.due && t.due <= now) }; })
    .sort((a, b) => (Date.parse(a.due) || Infinity) - (Date.parse(b.due) || Infinity) || a.addedOn.localeCompare(b.addedOn));
}

module.exports = { saveMeeting, saveUpdates, changesSince, openItems, migrate, lookups, linkRef, ownerKey };
