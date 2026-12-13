// One-time: someone's sign-in email and/or name changed (e.g. will@totalchb.com, Will Robbinson -> nate@totalchb.com,
// Nate Baker). Moves them in the hub's database so everything that was theirs is theirs under the new email and name.
// Run by the owner in Cloud Shell; prints counts only (no task titles, notes or other people).
//
//   node tools/rename-person.js --from=will@totalchb.com --to=nate@totalchb.com --name="Nate Baker"          count only
//   node tools/rename-person.js --from=will@totalchb.com --to=nate@totalchb.com --name="Nate Baker" --yes    make the changes
//   [--project=universal-task-tracker]
//
// What changes:
//  - meta/directory: their entry moves to the new email with the new name (role, department, photo, order kept).
//  - meta/companies, meta/managers, meta/people: the old email becomes the new one.
//  - meta/team: the old name becomes the new name.
//  - Their own list personal/<old>/items moves to personal/<new>/items (same task ids), then the old copies are deleted.
//  - Every task (tasks/*, personal/*/items/*): owner and subtask-owner names, "edited by" names and log/note authors
//    equal to an old name become the new name; '<company>:<old email>' in members and the list email become the new email.
//  - hubsync link records that point at their old list point at the new one.
// Only exact values are replaced: words inside task titles, notes or messages are never edited.
const path = require('path');
const admin = require(path.join(__dirname, '..', 'node_modules', 'firebase-admin'));

const arg = k => { const a = process.argv.slice(2).find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : ''; };
const yes = process.argv.includes('--yes');
const FROM = arg('from').toLowerCase(), TO = arg('to').toLowerCase(), NAME = arg('name').trim(), PROJECT = arg('project') || 'universal-task-tracker';
if (!/^[^@\s]+@[^@\s]+$/.test(FROM) || !/^[^@\s]+@[^@\s]+$/.test(TO) || !NAME) {
  console.error('Usage: node tools/rename-person.js --from=<old email> --to=<new email> --name="<new full name>" [--yes]'); process.exit(1);
}

if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const db = admin.firestore();

/** Replace exact values inside a document (deep). Returns [newValue, changed]. */
function swap(v, names) {
  if (typeof v === 'string') {
    if (names.has(v)) return [NAME, true];
    if (v === FROM) return [TO, true];
    const m = /^([a-z]+):(.+)$/.exec(v); if (m && m[2] === FROM) return [m[1] + ':' + TO, true];     // members: '<company>:<email>'
    if (v.startsWith('personal/' + FROM + '/')) return ['personal/' + TO + '/' + v.slice(('personal/' + FROM + '/').length), true];
    return [v, false];
  }
  if (Array.isArray(v)) { let ch = false; const out = v.map(x => { const [y, c] = swap(x, names); ch = ch || c; return y; }); return [out, ch]; }
  if (v && typeof v === 'object' && !(v instanceof admin.firestore.Timestamp) && !(v instanceof admin.firestore.DocumentReference)) {
    let ch = false; const out = {};
    for (const [k, x] of Object.entries(v)) { const [y, c] = swap(x, names); out[k] = y; ch = ch || c; }
    return [out, ch];
  }
  return [v, false];
}

async function main() {
  console.log(`${yes ? 'Moving' : 'Counting (nothing is changed)'}: ${FROM} -> ${TO}, name -> ${NAME} (project ${PROJECT}).`);
  const writes = []; const n = { meta: 0, listMoved: 0, listSkipped: 0, tasks: 0, hubsync: 0 };
  // the old names, from the data itself
  const dirRef = db.doc('meta/directory'), dirSnap = await dirRef.get(), people = (dirSnap.exists && dirSnap.data().people) || {};
  const pplRef = db.doc('meta/people'), pplSnap = await pplRef.get(), ppl = pplSnap.exists ? pplSnap.data() : {};
  const names = new Set([people[FROM] && people[FROM].name, (ppl.names || {})[FROM], ...arg('old-name').split('|')].map(x => (x || '').trim()).filter(x => x && x !== NAME));
  console.log(`Old name(s) found: ${names.size}. In the directory under the old email: ${people[FROM] ? 'yes' : 'no'}. Under the new email: ${people[TO] ? 'yes' : 'no'}.`);

  // meta/directory
  if (people[FROM] || (people[TO] && people[TO].name !== NAME)) {
    const next = { ...people }, rec = { ...(people[FROM] || {}), ...(people[TO] || {}), name: NAME };
    if (people[FROM] && people[FROM].photo && !(people[TO] && people[TO].photo)) rec.photo = people[FROM].photo;
    delete next[FROM]; next[TO] = rec; writes.push(b => b.set(dirRef, { people: next }, { merge: false })); n.meta++;
  }
  // meta/companies, meta/managers
  const cosRef = db.doc('meta/companies'), cos = (await cosRef.get()).data() || {};
  if (cos.access && cos.access[FROM]) { const a = { ...cos.access }; a[TO] = a[TO] || a[FROM]; delete a[FROM]; writes.push(b => b.set(cosRef, { ...cos, access: a })); n.meta++; }
  const mgrRef = db.doc('meta/managers'), mgr = (await mgrRef.get()).data() || {};
  if ((mgr.keys || []).includes(FROM)) { writes.push(b => b.set(mgrRef, { ...mgr, keys: [...new Set(mgr.keys.map(k => k === FROM ? TO : k))] })); n.meta++; }
  // meta/people (who has signed in, and the name Google gave them)
  if ((ppl.keys || []).includes(FROM) || (ppl.names || {})[FROM]) {
    const nm = { ...(ppl.names || {}) }; if (nm[FROM]) { nm[TO] = nm[TO] || NAME; delete nm[FROM]; }
    writes.push(b => b.set(pplRef, { ...ppl, keys: [...new Set((ppl.keys || []).map(k => k === FROM ? TO : k))], names: nm })); n.meta++;
  }
  // meta/team (names without a login)
  const teamRef = db.doc('meta/team'), team = (await teamRef.get()).data() || {};
  if ((team.names || []).some(x => names.has(x))) { writes.push(b => b.set(teamRef, { ...team, names: [...new Set(team.names.map(x => names.has(x) ? NAME : x))] })); n.meta++; }

  // their own list moves to the new email
  const oldList = await db.collection('personal').doc(FROM).collection('items').get(), moved = new Set();
  for (const d of oldList.docs) {
    const target = db.collection('personal').doc(TO).collection('items').doc(d.id);
    if ((await target.get()).exists) { n.listSkipped++; continue; }
    const [data] = swap(d.data(), names);
    writes.push(b => { b.set(target, data); b.delete(d.ref); }); moved.add(d.ref.path); n.listMoved++;
  }
  // every other task: names and emails
  const lists = await db.collection('personal').listDocuments();
  const cols = [db.collection('tasks'), ...lists.filter(r => r.id !== FROM).map(r => r.collection('items'))];
  for (const c of cols) for (const d of (await c.get()).docs) {
    const [data, ch] = swap(d.data(), names); if (ch) { writes.push(b => b.set(d.ref, data)); n.tasks++; }
  }
  for (const d of (await db.collection('hubsync').get()).docs) {
    const [data, ch] = swap(d.data(), names); if (ch) { writes.push(b => b.set(d.ref, data)); n.hubsync++; }
  }

  console.log(`Settings to update: ${n.meta}. Their own tasks to move: ${n.listMoved}${n.listSkipped ? ` (${n.listSkipped} skipped: already under the new email)` : ''}. Other tasks to update: ${n.tasks}. Link records to update: ${n.hubsync}.`);
  if (!yes) { console.log('Nothing was changed. Run again with --yes to make these changes.'); return; }
  for (let i = 0; i < writes.length; i += 200) { const b = db.batch(); writes.slice(i, i + 200).forEach(w => w(b)); await b.commit(); }
  console.log(`Done: ${writes.length} changes saved. ${NAME} signs in with ${TO} and finds everything that was ${FROM}'s.`);
}
main().catch(e => { console.error('Failed:', e.message); process.exit(1); });
