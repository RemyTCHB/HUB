// POST /api/dispo-daily: the Grok bot from the daily DISPO meeting (api/_lib/dispodaily.js has the rules; Grok's side is
// docs/DISPO-DAILY-API.md). Signed like the other connected apps (X-Hub-Timestamp, X-Hub-Signature) with
// DISPO_DAILY_SECRET (Vercel setting; Grok keeps the same value).
//   { action: "meeting", date, items }  creates or adds to that day's task, "DISPO DAILY - Mon 11/30/2026" (MGMT)
//   { action: "update", items }         changes items already in the hub (done, reopened, removed, renamed, re-dated…)
//   { action: "changes", since }        what changed in the hub since Grok's cursor (Grok asks every two hours)
// Task owner: HUB_DISPO_DAILY_OWNER (default carlos@totalchb.com). Grok's own changes are never reported back to it.
// Each item's last known state is kept in hubsync/dispo-daily-<id>, the changes in dispoDailyChanges/ (server only).
// Logs counts only.
const { db, rawBody, team, personKey, send } = require('./_lib/hub');
const { verify } = require('./_lib/titleagent');
const DD = require('./_lib/dispodaily');

const MAX = 200;
const linkRef = id => db().doc('hubsync/dispo-daily-' + String(id).replace(/[^\w.:@-]/g, '_'));
const linkFor = (id, taskId, date, sub, emailOf) => ({ app: DD.EXT, item: id, task: taskId, date, last: DD.stateOf(sub, emailOf), removed: false, at: Date.now() });
const out = (sub, emailOf) => { const s = DD.stateOf(sub, emailOf); return { status: s.status, title: s.title, assignee: s.assignee, due: s.due ? new Date(s.due).toISOString() : null }; };

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const body = await rawBody(req), secret = process.env.DISPO_DAILY_SECRET;
  if (!secret) return send(res, 503, { error: 'The hub is not set up for DISPO DAILY yet (DISPO_DAILY_SECRET).' });
  if (!verify(secret, body, req.headers['x-hub-timestamp'], req.headers['x-hub-signature'])) return send(res, 401, { error: 'Bad signature.' });
  let p; try { p = JSON.parse(body) || {}; } catch (e) { return send(res, 400, { error: 'Not JSON.' }); }
  try {
    const who = await team();
    const nameOf = email => { const k = personKey(String(email || '').toLowerCase()); return (who.people[k] && who.people[k].name) || ''; };
    const emailOf = name => who.keyOfName(name) || '';
    const byOf = email => (email ? `${nameOf(email) || String(email).toLowerCase()} (via Grok)` : DD.APP);
    const now = Date.now();

    if (p.action === 'meeting') {
      if (!DD.isDate(p.date)) return send(res, 400, { error: 'date must be the meeting day as YYYY-MM-DD.' });
      if (!Array.isArray(p.items) || !p.items.length || p.items.length > MAX) return send(res, 400, { error: `items: 1 to ${MAX} action items.` });
      const bad = p.items.map(it => DD.badItem(it, false)).find(Boolean);
      if (bad) return send(res, 400, { error: bad });
      if (new Set(p.items.map(it => it.id)).size !== p.items.length) return send(res, 400, { error: 'Each item id may appear once.' });
      const ownerKey = (process.env.HUB_DISPO_DAILY_OWNER || 'carlos@totalchb.com').toLowerCase();
      const ref = db().doc('tasks/dd-' + p.date);
      const r = await db().runTransaction(async tx => {
        const snap = await tx.get(ref), task = snap.exists ? snap.data() : null;
        const missing = p.items.filter(it => !(task && (task.subs || []).some(s => DD.itemIdOf(s) === it.id)) && !(it.title || '').trim());
        if (missing.length) return { error: `${missing[0].id}: a new item needs a title.` };
        const r = DD.applyMeeting(task, p.items, { now, date: p.date, owner: who.nameOf(ownerKey) === ownerKey ? '' : who.nameOf(ownerKey), nameOf, by: DD.APP });
        if (r.changed) tx.set(ref, { ...r.task, members: who.members(r.task, '') });
        r.results.forEach(x => tx.set(linkRef(x.id), linkFor(x.id, ref.id, p.date, x.sub, emailOf)));
        return r;
      });
      if (r.error) return send(res, 400, { error: r.error });
      console.log(`dispo-daily meeting: ${r.results.length} items, ${r.created ? 'created' : r.changed ? 'updated' : 'no change'}, ${r.unmatched.length} unmatched`);
      return send(res, 200, { ok: true, task: ref.id, title: r.task.title, created: r.created, items: r.results.map(x => ({ id: x.id, ...out(x.sub, emailOf) })), unmatched: r.unmatched });
    }

    if (p.action === 'update') {
      if (!Array.isArray(p.items) || !p.items.length || p.items.length > MAX) return send(res, 400, { error: `items: 1 to ${MAX} changes.` });
      const bad = p.items.map(it => DD.badItem(it, false) || (it.by !== undefined && !/^[^@\s]+@[^@\s]+$/.test(String(it.by)) ? `${it.id}: by must be an email` : '')).find(Boolean);
      if (bad) return send(res, 400, { error: bad });
      const links = await Promise.all(p.items.map(it => linkRef(it.id).get()));
      const byTask = {}, notFound = [];
      p.items.forEach((it, i) => { const l = links[i].exists ? links[i].data() : null;
        if (!l || l.removed || !l.task) notFound.push(it.id); else (byTask[l.task] = byTask[l.task] || { date: l.date, items: [] }).items.push(it); });
      const results = [], unmatched = new Set();
      for (const [taskId, g] of Object.entries(byTask)) {
        const ref = db().doc('tasks/' + taskId);
        await db().runTransaction(async tx => {
          const snap = await tx.get(ref);
          if (!snap.exists) { g.items.forEach(it => notFound.push(it.id)); return; }
          // Each change is recorded as made by the person who told Grok (by), else by DISPO DAILY.
          let task = snap.data(), changed = false; const done = [];
          for (const it of g.items) {
            const r = DD.applyUpdates(task, [it], { now, nameOf, by: byOf(it.by) });
            task = r.task; changed = changed || r.changed; r.unmatched.forEach(u => unmatched.add(u));
            const x = r.results[0];
            if (!x.sub) notFound.push(it.id); else done.push(x);
          }
          if (changed) tx.set(ref, { ...task, members: who.members(task, '') });
          done.forEach(x => { tx.set(linkRef(x.id), linkFor(x.id, taskId, g.date, x.sub, emailOf)); results.push({ id: x.id, ...out(x.sub, emailOf) }); });
        });
      }
      console.log(`dispo-daily update: ${results.length} items, ${notFound.length} not found, ${unmatched.size} unmatched`);
      return send(res, 200, { ok: true, items: results, notFound, unmatched: [...unmatched] });
    }

    if (p.action === 'changes') {
      const since = p.since === undefined || p.since === null || p.since === '' ? now - 24 * 3600e3 : Number(p.since);
      if (!Number.isFinite(since)) return send(res, 400, { error: 'since must be the cursor from the last answer.' });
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
      const changes = snap.docs.map(d => { const { at, ...c } = d.data(); return c; });
      const cursor = snap.docs.length ? String(snap.docs[snap.docs.length - 1].data().at) : String(Math.max(since, 0));
      console.log(`dispo-daily changes: ${found.length} new, ${changes.length} sent`);
      return send(res, 200, { ok: true, cursor, more: snap.docs.length === 500, changes });
    }

    send(res, 400, { error: 'action must be meeting, update or changes.' });
  } catch (e) {
    console.error('dispo-daily failed', p && p.action, e.code || '', e.message || '');
    send(res, 500, { error: 'The hub could not do that just now. Send it again.' });
  }
};
