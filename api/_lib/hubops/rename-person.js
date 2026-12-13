// POST /api/hub/rename-person { from, to, name }: Remy changes someone's name and / or sign-in email everywhere in the
// hub, in one go (Team Members → Change Name / Email). Moves their entry in Team Members (role, departments, photo,
// companies, manager), their own list (personal/<from>/items → personal/<to>/items), their task templates, their Daily
// Digest setting and their sign-in name; renames them as owner on every task and subtask and in every task's members.
// Notes and activity keep the old name (history). Logs counts only.
const { app, db, rawBody, personKey, send } = require('../hub');
const { renameInTask, badChange } = require('../people');

const ADMIN = 'systems@totalchb.com';

async function commitAll(ops) {   // [(batch) => void], 400 writes a batch
  for (let i = 0; i < ops.length; i += 400) { const b = db().batch(); ops.slice(i, i + 400).forEach(op => op(b)); await b.commit(); }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  let claims;
  try { claims = await app().auth().verifyIdToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')); }
  catch (e) { return send(res, 401, { error: 'Sign in again.' }); }
  if (personKey(String(claims.email || '').toLowerCase()) !== ADMIN || claims.imp) return send(res, 403, { error: 'Only Remy can change a name or email.' });
  let p; try { p = JSON.parse((await rawBody(req)) || '{}') || {}; } catch (e) { return send(res, 400, { error: 'Not JSON.' }); }
  const from = String(p.from || '').trim().toLowerCase(), to = personKey(String(p.to || '').trim().toLowerCase()), name = String(p.name || '').trim().replace(/\s+/g, ' ');
  try {
    const dirRef = db().doc('meta/directory'), dir = ((await dirRef.get()).data() || {}).people || {};
    const bad = badChange({ from, to, name, people: dir });
    if (bad) return send(res, 400, { error: bad });
    const peopleRef = db().doc('meta/people'), pp = (await peopleRef.get()).data() || {};
    const oldNames = [...new Set([dir[from].name, (pp.names || {})[from]].filter(Boolean))];
    const moved = from !== to, ops = [], last = [];   // last: Team Members etc., so a run cut short can simply run again

    // Team Members, managers, companies, sign-in names, the owner list
    const people = { ...dir }; const rec = { ...people[from], name }; delete people[from]; people[to] = rec;
    last.push(b => b.set(dirRef, { people }, { merge: false }));
    if (moved) {
      const mRef = db().doc('meta/managers'), m = (await mRef.get()).data();
      if (m && (m.keys || []).includes(from)) last.push(b => b.set(mRef, { ...m, keys: m.keys.map(k => (k === from ? to : k)) }));
      const cRef = db().doc('meta/companies'), c = (await cRef.get()).data();
      if (c && c.access && c.access[from]) { const access = { ...c.access, [to]: c.access[from] }; delete access[from]; last.push(b => b.set(cRef, { ...c, access })); }
    }
    const names = { ...(pp.names || {}) }; if (names[from] !== undefined || moved) { delete names[from]; names[to] = name; }
    last.push(b => b.set(peopleRef, { ...pp, names, keys: [...new Set((pp.keys || []).map(k => (k === from ? to : k)))] }));
    const tRef = db().doc('meta/team'), team = (await tRef.get()).data();
    if (team && Array.isArray(team.names) && team.names.some(n => oldNames.includes(n))) last.push(b => b.set(tRef, { ...team, names: [...new Set(team.names.map(n => (oldNames.includes(n) ? name : n)))] }));

    // Every task: owners, subtask owners, members; their own list moves to the new email
    const [mgmt, items] = await Promise.all([db().collection('tasks').get(), db().collectionGroup('items').get()]);
    let renamed = 0, movedTasks = 0;
    for (const d of [...mgmt.docs, ...items.docs.filter(x => x.ref.path.startsWith('personal/'))]) {
      const t = d.data(), n = renameInTask(t, oldNames, name, from, to), data = n || t;
      if (n) renamed++;
      if (moved && d.ref.path.startsWith(`personal/${from}/items/`)) {
        movedTasks++; const dest = db().doc(`personal/${to}/items/${d.id}`);
        ops.push(b => b.set(dest, data)); ops.push(b => b.delete(d.ref));
      } else if (n) ops.push(b => b.set(d.ref, n));
    }

    // Task templates, Daily Digest setting, who's online
    if (moved) {
      const tpl = await db().doc('templates/' + from).get();
      if (tpl.exists) { ops.push(b => b.set(db().doc('templates/' + to), tpl.data())); ops.push(b => b.delete(tpl.ref)); }
      const gRef = db().doc('meta/digest'), g = (await gRef.get()).data();
      if (g) { const fix = o => { if (!o || !(from in o)) return o; const x = { ...o, [to]: o[from] }; delete x[from]; return x; };
        if ((g.off && from in g.off) || (g.testAt && from in g.testAt)) ops.push(b => b.set(gRef, { ...g, off: fix(g.off) || {}, testAt: fix(g.testAt) || {} })); }
      ops.push(b => b.delete(db().doc('presence/' + from)));
    }

    await commitAll(ops);
    await commitAll(last);
    console.log(`rename-person: ${renamed} tasks renamed, ${movedTasks} tasks moved, ${ops.length + last.length} writes`);
    send(res, 200, { ok: true, renamed, moved: movedTasks, name, email: to });
  } catch (e) {
    console.error('rename-person failed', e.code || '', e.message || '');
    send(res, 500, { error: 'The change could not be finished. Try again; running it twice is safe.' });
  }
};
