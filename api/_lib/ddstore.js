// DISPO DAILY in the database: saving a meeting, applying changes, listing what changed in the hub and what's open,
// for the Grok bot's API (api/dispo-daily.js). Rules: api/_lib/dispodaily.js.
// Each meeting is a task in the DISPO owner's list (owner 2026-12-03: in DISPO, not MGMT), personal/<owner>/items/dd-<date>;
// the owner is HUB_DISPO_DAILY_OWNER (default carlos@totalchb.com, the DISPO Team Leader), so the meetings show under
// DISPO in Team, and everyone with an item sees it as theirs. Meetings first saved in MGMT (tasks/dd-<date>) are moved
// there on the next call. Each item's last known state is hubsync/dispo-daily-<id> (task = the task's path); changes for
// the bot are dispoDailyChanges/ (server only).
const { db, personKey } = require('./hub');
const DD = require('./dispodaily');

const ownerKey = () => personKey((process.env.HUB_DISPO_DAILY_OWNER || 'carlos@totalchb.com').toLowerCase());
const listPath = () => `personal/${ownerKey()}/items`;
const taskRef = date => db().doc(`${listPath()}/dd-${date}`);
const linkRef = id => db().doc('hubsync/dispo-daily-' + String(id).replace(/[^\w.:@-]/g, '_'));
const linkFor = (id, path, date, sub, emailOf) => ({ app: DD.EXT, item: id, task: path, date, last: DD.stateOf(sub, emailOf), removed: false, at: Date.now() });
// A link's task: a path now; an MGMT task id ('dd-<date>') from before the move.
const pathOf = l => (String(l.task || '').includes('/') ? l.task : 'tasks/' + l.task);
// Members as the page keeps them: everyone with part of the task, but not the list's owner or managers.
const membersOf = (who, t) => who.members(t, ownerKey());
/** Name / email lookups from the team directory (api/_lib/hub.js team()). */
const lookups = who => ({
  nameOf: email => { const k = personKey(String(email || '').toLowerCase()); return (who.people[k] && who.people[k].name) || ''; },
  emailOf: name => who.keyOfName(name) || '',
});
/** An item as the outside side sees it. */
const view = (id, sub, emailOf) => { const s = DD.stateOf(sub, emailOf); return { id, status: s.status, title: s.title, assignee: s.assignee, due: s.due ? new Date(s.due).toISOString() : null }; };

/** Move meetings saved in MGMT (before 2026-12-03) into the DISPO owner's list, and point their items' links there. */
async function moveFromMgmt(who) {
  const old = await db().collection('tasks').where('source', '==', DD.APP).get();
  let moved = 0;
  for (const d of old.docs) {
    const t = d.data(), date = (t.ext && t.ext.date) || d.id.replace(/^dd-/, ''), to = taskRef(date);
    await db().runTransaction(async tx => {
      const there = await tx.get(to);
      if (!there.exists) tx.set(to, { ...t, members: membersOf(who, t) });
      else {   // both exist (unlikely): keep the DISPO one and add any subtask it doesn't have
        const keep = there.data(), have = new Set((keep.subs || []).map(s => s.id));
        tx.set(to, { ...keep, subs: [...(keep.subs || []), ...(t.subs || []).filter(s => !have.has(s.id))] });
      }
      tx.delete(d.ref);
    });
    const links = await db().collection('hubsync').where('task', 'in', [d.id, d.ref.path]).get();
    for (let i = 0; i < links.docs.length; i += 400) { const b = db().batch(); links.docs.slice(i, i + 400).forEach(l => b.update(l.ref, { task: to.path })); await b.commit(); }
    moved++;
  }
  if (moved) console.log(`dispo-daily: ${moved} meetings moved from MGMT to DISPO`);
  return moved;
}

/** Every DISPO DAILY meeting task: { path, data }. */
async function meetings() {
  const [mine, mgmt] = await Promise.all([db().collection(listPath()).where('source', '==', DD.APP).get(), db().collection('tasks').where('source', '==', DD.APP).get()]);
  return [...mine.docs, ...mgmt.docs].map(d => ({ path: d.ref.path, data: d.data() }));
}

/** Create or add to a meeting's task. Returns { error } or { task, created, changed, items, unmatched }. */
async function saveMeeting(who, date, items, by = DD.APP) {
  const { nameOf, emailOf } = lookups(who), now = Date.now(), key = ownerKey();
  const owner = who.nameOf(key) === key ? '' : who.nameOf(key);
  const ref = taskRef(date);
  return db().runTransaction(async tx => {
    const snap = await tx.get(ref), task = snap.exists ? snap.data() : null;
    const missing = items.filter(it => !(task && (task.subs || []).some(s => DD.itemIdOf(s) === it.id)) && !(it.title || '').trim());
    if (missing.length) return { error: `${missing[0].id}: a new item needs a title.` };
    const r = DD.applyMeeting(task, items, { now, date, owner, nameOf, by });
    if (r.changed) tx.set(ref, { ...r.task, members: membersOf(who, r.task) });
    r.results.forEach(x => tx.set(linkRef(x.id), linkFor(x.id, ref.path, date, x.sub, emailOf)));
    return { task: r.task, created: r.created, changed: r.changed, items: r.results.map(x => view(x.id, x.sub, emailOf)), unmatched: r.unmatched };
  });
}

/** Change items already in the hub. byOf(item) labels each change. Returns { items, notFound, unmatched }. */
async function saveUpdates(who, items, byOf) {
  const { nameOf, emailOf } = lookups(who), now = Date.now();
  const links = await Promise.all(items.map(it => linkRef(it.id).get()));
  const byTask = {}, notFound = [];
  items.forEach((it, i) => { const l = links[i].exists ? links[i].data() : null;
    if (!l || l.removed || !l.task) notFound.push(it.id); else { const p = pathOf(l); (byTask[p] = byTask[p] || { date: l.date, items: [] }).items.push(it); } });
  const results = [], unmatched = new Set();
  for (const [path, g] of Object.entries(byTask)) {
    await db().runTransaction(async tx => {
      let ref = db().doc(path), snap = await tx.get(ref);
      if (!snap.exists && g.date) { ref = taskRef(g.date); snap = await tx.get(ref); }   // moved since
      if (!snap.exists) { g.items.forEach(it => notFound.push(it.id)); return; }
      let task = snap.data(), changed = false; const done = [];
      for (const it of g.items) {
        const r = DD.applyUpdates(task, [it], { now, nameOf, by: byOf(it) });
        task = r.task; changed = changed || r.changed; r.unmatched.forEach(u => unmatched.add(u));
        if (!r.results[0].sub) notFound.push(it.id); else done.push(r.results[0]);
      }
      if (changed) tx.set(ref, { ...task, members: membersOf(who, task) });
      done.forEach(x => { tx.set(linkRef(x.id), linkFor(x.id, ref.path, g.date, x.sub, emailOf)); results.push(view(x.id, x.sub, emailOf)); });
    });
  }
  return { items: results, notFound, unmatched: [...unmatched] };
}

/** The bot's "changes": record what changed in the hub since the bot last knew, then the changes after `since`. */
async function changesSince(who, since) {
  const { emailOf } = lookups(who), now = Date.now();
  const [tasks, links] = await Promise.all([meetings(), db().collection('hubsync').where('app', '==', DD.EXT).get()]);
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

/** Every open DISPO DAILY item, grouped by its owner's email: { email: [{ id, title, due, date, task }] } (what the bot reminds about). */
async function openByPerson(who) {
  const { emailOf } = lookups(who), out = {};
  for (const { data: t } of await meetings()) {
    for (const s of t.subs || []) {
      if (s.done || s.status === 'cancelled' || !s.owner) continue;
      const email = emailOf(s.owner); if (!email) continue;
      (out[email] = out[email] || []).push({ id: DD.itemIdOf(s), title: s.title, due: s.due || null, date: (t.ext && t.ext.date) || '', task: t.title });
    }
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => (a.due || Infinity) - (b.due || Infinity) || a.date.localeCompare(b.date));
  return out;
}

module.exports = { saveMeeting, saveUpdates, changesSince, openByPerson, moveFromMgmt, lookups, linkRef, ownerKey };
