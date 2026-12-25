// POST /api/hub/move-tasks { from, to }: Remy moves everything of one person's to another before removing them
// (Team Members → Move Tasks). Every task and subtask they own, open or finished, gets the new owner, and their own list
// joins the new person's list. Notes and activity keep the old name (history). The link records the connected apps keep
// (hubsync/) follow the tasks that moved. Team Members itself isn't touched: remove the person there afterwards.
// Logs counts only.
const { app, db, rawBody, personKey, send } = require('../hub');
const { badMove, planMove } = require('../people');
const { KINDS } = require('../dailies');

const ADMIN = 'systems@totalchb.com';
// The lists the connected apps write into (as in api/dispo-ops, api/title-agent, api/hooks/ghl.js and api/_lib/ddstore.js).
const appLists = () => [process.env.HUB_DISPO_OWNER || 'carlos@totalchb.com', process.env.HUB_TITLE_OWNER || 'monz@totalchb.com',
  process.env.GHL_DEPLOY_FOR || 'monz@totalchb.com', ...Object.values(KINDS).map(K => process.env[K.owner] || K.ownerDefault)]
  .map(k => personKey(String(k).toLowerCase()));

async function commitAll(ops) {   // [(batch) => void], 400 writes a batch
  for (let i = 0; i < ops.length; i += 400) { const b = db().batch(); ops.slice(i, i + 400).forEach(op => op(b)); await b.commit(); }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  let claims;
  try { claims = await app().auth().verifyIdToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')); }
  catch (e) { return send(res, 401, { error: 'Sign in again.' }); }
  if (personKey(String(claims.email || '').toLowerCase()) !== ADMIN || claims.imp) return send(res, 403, { error: 'Only Remy can move someone\'s tasks.' });
  let p; try { p = JSON.parse((await rawBody(req)) || '{}') || {}; } catch (e) { return send(res, 400, { error: 'Not JSON.' }); }
  const from = personKey(String(p.from || '').trim().toLowerCase()), to = personKey(String(p.to || '').trim().toLowerCase());
  try {
    const dir = ((await db().doc('meta/directory').get()).data() || {}).people || {};
    const bad = badMove({ from, to, people: dir, locked: appLists() });
    if (bad) return send(res, 400, { error: bad });
    const pp = (await db().doc('meta/people').get()).data() || {};
    const oldNames = [...new Set([dir[from].name, (pp.names || {})[from]].filter(Boolean))], toName = dir[to].name || to;
    const [mgmt, items, links] = await Promise.all([db().collection('tasks').get(), db().collectionGroup('items').get(), db().collection('hubsync').get()]);
    const docs = [...mgmt.docs, ...items.docs.filter(x => x.ref.path.startsWith('personal/'))].map(d => ({ path: d.ref.path, id: d.id, data: d.data() }));
    const plan = planMove(docs, { from, to, oldNames, toName });
    const ops = plan.sets.map(s => b => b.set(db().doc(s.path), s.data));
    let relinked = 0;
    for (const l of links.docs) {   // dispo-ops / title-agent keep `path`, the dailies keep `task`
      const v = l.data(), fix = {};
      if (v.path && plan.moved[v.path]) fix.path = plan.moved[v.path];
      if (v.task && plan.moved[v.task]) fix.task = plan.moved[v.task];
      if (Object.keys(fix).length) { relinked++; ops.push(b => b.set(l.ref, fix, { merge: true })); }
    }
    await commitAll(ops);   // the new copies first, so a run cut short loses nothing; running it again is safe
    await commitAll(plan.deletes.map(path => b => b.delete(db().doc(path))));
    const moved = plan.deletes.length;
    console.log(`move-tasks: ${plan.changed} tasks given the new owner, ${moved} moved list, ${relinked} links updated`);
    send(res, 200, { ok: true, changed: plan.changed, moved, name: toName, from: dir[from].name || from });
  } catch (e) {
    console.error('move-tasks failed', e.code || '', e.message || '');
    send(res, 500, { error: 'The move could not be finished. Try again; running it twice is safe.' });
  }
};
