// DISPO DAILY in the database: saving a meeting, applying changes and listing what changed in the hub, shared by
// Grok's API (api/dispo-daily.js), the Slack bot (api/slack.js) and the morning reminders. Rules: api/_lib/dispodaily.js.
// Each meeting is MGMT task tasks/dd-<date>; each item's last known state is hubsync/dispo-daily-<id> (what the outside
// side last knew); changes for Grok are dispoDailyChanges/ (server only).
const { db, personKey } = require('./hub');
const DD = require('./dispodaily');

const linkRef = id => db().doc('hubsync/dispo-daily-' + String(id).replace(/[^\w.:@-]/g, '_'));
const linkFor = (id, taskId, date, sub, emailOf) => ({ app: DD.EXT, item: id, task: taskId, date, last: DD.stateOf(sub, emailOf), removed: false, at: Date.now() });
/** Name / email lookups from the team directory (api/_lib/hub.js team()). */
const lookups = who => ({
  nameOf: email => { const k = personKey(String(email || '').toLowerCase()); return (who.people[k] && who.people[k].name) || ''; },
  emailOf: name => who.keyOfName(name) || '',
});
/** An item as the outside side sees it. */
const view = (id, sub, emailOf) => { const s = DD.stateOf(sub, emailOf); return { id, status: s.status, title: s.title, assignee: s.assignee, due: s.due ? new Date(s.due).toISOString() : null }; };

/** Create or add to a meeting's task. Returns { error } or { task, created, changed, items, unmatched }. */
async function saveMeeting(who, date, items, by = DD.APP) {
  const { nameOf, emailOf } = lookups(who), now = Date.now();
  const ownerKey = (process.env.HUB_DISPO_DAILY_OWNER || 'carlos@totalchb.com').toLowerCase();
  const owner = who.nameOf(ownerKey) === ownerKey ? '' : who.nameOf(ownerKey);
  const ref = db().doc('tasks/dd-' + date);
  return db().runTransaction(async tx => {
    const snap = await tx.get(ref), task = snap.exists ? snap.data() : null;
    const missing = items.filter(it => !(task && (task.subs || []).some(s => DD.itemIdOf(s) === it.id)) && !(it.title || '').trim());
    if (missing.length) return { error: `${missing[0].id}: a new item needs a title.` };
    const r = DD.applyMeeting(task, items, { now, date, owner, nameOf, by });
    if (r.changed) tx.set(ref, { ...r.task, members: who.members(r.task, '') });
    r.results.forEach(x => tx.set(linkRef(x.id), linkFor(x.id, ref.id, date, x.sub, emailOf)));
    return { task: r.task, created: r.created, changed: r.changed, items: r.results.map(x => view(x.id, x.sub, emailOf)), unmatched: r.unmatched };
  });
}

/** Change items already in the hub. byOf(item) labels each change. Returns { items, notFound, unmatched }. */
async function saveUpdates(who, items, byOf) {
  const { nameOf, emailOf } = lookups(who), now = Date.now();
  const links = await Promise.all(items.map(it => linkRef(it.id).get()));
  const byTask = {}, notFound = [];
  items.forEach((it, i) => { const l = links[i].exists ? links[i].data() : null;
    if (!l || l.removed || !l.task) notFound.push(it.id); else (byTask[l.task] = byTask[l.task] || { date: l.date, items: [] }).items.push(it); });
  const results = [], unmatched = new Set();
  for (const [taskId, g] of Object.entries(byTask)) {
    const ref = db().doc('tasks/' + taskId);
    await db().runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) { g.items.forEach(it => notFound.push(it.id)); return; }
      let task = snap.data(), changed = false; const done = [];
      for (const it of g.items) {
        const r = DD.applyUpdates(task, [it], { now, nameOf, by: byOf(it) });
        task = r.task; changed = changed || r.changed; r.unmatched.forEach(u => unmatched.add(u));
        if (!r.results[0].sub) notFound.push(it.id); else done.push(r.results[0]);
      }
      if (changed) tx.set(ref, { ...task, members: who.members(task, '') });
      done.forEach(x => { tx.set(linkRef(x.id), linkFor(x.id, taskId, g.date, x.sub, emailOf)); results.push(view(x.id, x.sub, emailOf)); });
    });
  }
  return { items: results, notFound, unmatched: [...unmatched] };
}

/** Grok's "changes": record what changed in the hub since the outside side last knew, then the changes after `since`. */
async function changesSince(who, since) {
  const { emailOf } = lookups(who), now = Date.now();
  const [tasks, links] = await Promise.all([db().collection('tasks').where('source', '==', DD.APP).get(), db().collection('hubsync').where('app', '==', DD.EXT).get()]);
  const known = Object.fromEntries(links.docs.map(d => [d.data().item, d.data()]));
  const found = DD.diffChanges(tasks.docs.map(d => ({ id: d.id, ...d.data() })), known, emailOf, now);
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

/** Every open DISPO DAILY item, grouped by its owner's email: { email: [{ id, title, due, date, task }] } (for reminders). */
async function openByPerson(who) {
  const { emailOf } = lookups(who), out = {};
  const tasks = await db().collection('tasks').where('source', '==', DD.APP).get();
  for (const d of tasks.docs) {
    const t = d.data();
    for (const s of t.subs || []) {
      if (s.done || s.status === 'cancelled' || !s.owner) continue;
      const email = emailOf(s.owner); if (!email) continue;
      (out[email] = out[email] || []).push({ id: DD.itemIdOf(s), title: s.title, due: s.due || null, date: (t.ext && t.ext.date) || '', task: t.title });
    }
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => (a.due || Infinity) - (b.due || Infinity) || a.date.localeCompare(b.date));
  return out;
}

module.exports = { saveMeeting, saveUpdates, changesSince, openByPerson, lookups, linkRef };
