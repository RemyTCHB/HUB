// POST /api/hub/relink-photos { apply }: Remy (or ai@, owner 2026-12-21) gives each person in Team Members who has no photo their newest photo from
// Storage (avatars/<email>/). Without apply it only says what it would do. Never replaces a photo someone has, never
// adds people. Logs counts only.
const { randomUUID } = require('crypto');
const { app, db, rawBody, personKey, send } = require('../hub');
const { BUCKET, photoUrl, newestPhotos, relinkPlan } = require('../photos');

const RELINKERS = ['systems@totalchb.com', 'ai@totalchb.com'];   // who may relink photos (owner 2026-12-21); everyone else is refused

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  let claims;
  try { claims = await app().auth().verifyIdToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')); }
  catch (e) { return send(res, 401, { error: 'Sign in again.' }); }
  if (!RELINKERS.includes(personKey(String(claims.email || '').toLowerCase())) || claims.imp) return send(res, 403, { error: 'Only Remy and ai@totalchb.com can relink photos.' });
  let p; try { p = JSON.parse((await rawBody(req)) || '{}') || {}; } catch (e) { return send(res, 400, { error: 'Not JSON.' }); }
  try {
    const bucket = app().storage().bucket(BUCKET);
    const [files] = await bucket.getFiles({ prefix: 'avatars/' });
    const list = files.filter(f => /^image\//.test((f.metadata || {}).contentType || 'image/'))
      .map(f => ({ name: f.name, at: Date.parse((f.metadata || {}).timeCreated || '') || 0, token: String(((f.metadata || {}).metadata || {}).firebaseStorageDownloadTokens || '').split(',')[0], f }));
    const dirRef = db().doc('meta/directory'), dir = await dirRef.get();
    if (!dir.exists) return send(res, 409, { error: 'There is no Team Members list to add photos to.' });
    const plan = relinkPlan(dir.data().people || {}, newestPhotos(list));
    const answer = l => l.map(x => ({ email: x.email, name: x.name, url: x.url || '' }));
    if (!p.apply) { console.log('relink-photos preview:', plan.link.length, 'to link,', plan.already, 'have one,', plan.noEntry.length, 'not in Team Members'); return send(res, 200, { link: answer(plan.link), already: plan.already, noEntry: plan.noEntry }); }

    // A file uploaded without a download token gets one, so it has a link like the rest.
    for (const x of plan.link) {
      let token = x.file.token;
      if (!token) { token = randomUUID(); await x.file.f.setMetadata({ metadata: { firebaseStorageDownloadTokens: token } }); }
      x.url = photoUrl(BUCKET, x.file.name, token);
    }
    // Only people who are still there and still have no photo, read again inside the write.
    const FP = app().firestore.FieldPath, done = [];
    await db().runTransaction(async tx => {
      done.length = 0;
      const people = ((await tx.get(dirRef)).data() || {}).people || {}, args = [];
      plan.link.forEach(x => { if (people[x.email] && !people[x.email].photo) { args.push(new FP('people', x.email, 'photo'), x.url); done.push(x); } });
      if (args.length) tx.update(dirRef, ...args);
    });
    console.log('relink-photos applied:', done.length, 'linked,', plan.noEntry.length, 'not in Team Members');
    return send(res, 200, { linked: answer(done), already: plan.already, noEntry: plan.noEntry });
  } catch (e) {
    console.error('relink-photos failed:', e.code || e.message);
    return send(res, 500, { error: 'Could not relink the photos. Try again.' });
  }
};
