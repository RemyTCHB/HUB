// POST /api/hub/login-as: Remy signs in as a team member to check their view (Team Members → Login As User), and
// { back: true } from that borrowed sign-in returns him to his own account without Google (Back To Remy).
// Remy: anyone. Admins (owner, 2026-12-14): Team Leaders and Members only, never a Manager or an Admin. Never from a
// borrowed sign-in. The hub signs them in with a one-time Firebase sign-in for that person
// (a custom token marked imp: Remy's email), so they see and change exactly what that person can. Each use is kept in
// audit/ (server only). Logs counts only.
const { app, db, rawBody, team, personKey, send } = require('../hub');

const ADMIN = 'systems@totalchb.com';
const ALIASES = { 'brandy@totalchb.com': ['brandy@kpidriver.com'], 'systems@totalchb.com': ['systems@kpidriver.com'] };

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  let claims;
  try { claims = await app().auth().verifyIdToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')); }
  catch (e) { return send(res, 401, { error: 'Sign in again.' }); }
  const email = String(claims.email || '').toLowerCase();
  let body; try { body = JSON.parse(await rawBody(req) || '{}'); } catch (e) { return send(res, 400, { error: 'Not JSON.' }); }
  // Back To Remy: only a sign-in Remy started (it carries imp: his email) can take him back to his own account.
  if (body && body.back === true) {
    const imp = String(claims.imp || '').toLowerCase();
    if (!imp) return send(res, 403, { error: 'Not a Login As session.' });
    if (personKey(imp) !== ADMIN) { const who = await team(); if (!who.admins.includes(personKey(imp))) return send(res, 403, { error: 'Not a Login As session.' }); }
    try {
      const remy = await app().auth().getUserByEmail(imp);
      const token = await app().auth().createCustomToken(remy.uid);
      await db().collection('audit').add({ kind: 'back', by: personKey(imp), from: personKey(email), at: Date.now() });
      console.log('hub login-as: back');
      return send(res, 200, { token });
    } catch (e) {
      console.error('hub login-as back failed', e.code || '', e.message || '');
      return send(res, 500, { error: 'Could not switch back. Sign in with Google.' });
    }
  }
  if (!claims.email_verified || claims.imp) return send(res, 403, { error: 'Only Remy and Admins can do this.' });
  const me = personKey(email), target = String((body && body.email) || '').trim().toLowerCase();
  if (!/^[^@\s/]+@(totalchb|kpidriver)\.com$/.test(target) || personKey(target) === ADMIN || personKey(target) === me) return send(res, 400, { error: 'Which team member?' });
  try {
    if (me !== ADMIN) {
      const who = await team(), t = personKey(target);
      if (!who.admins.includes(me)) return send(res, 403, { error: 'Only Remy and Admins can do this.' });
      if (who.managers.includes(t) || who.admins.includes(t)) return send(res, 403, { error: 'Admins can\'t Login As a Manager or another Admin.' });
    }
    let user = null;
    for (const e of [target, ...(ALIASES[target] || [])]) { try { user = await app().auth().getUserByEmail(e); break; } catch (err) { if (err.code !== 'auth/user-not-found') throw err; } }
    if (!user) return send(res, 404, { error: 'They have not signed in to the hub yet, so there is no account to open.' });
    if (user.disabled) return send(res, 403, { error: 'That account is turned off.' });
    const token = await app().auth().createCustomToken(user.uid, { imp: email });
    await db().collection('audit').add({ kind: 'login as', by: me, as: personKey(target), at: Date.now() });
    console.log('hub login-as: ok');
    send(res, 200, { token });
  } catch (e) {
    console.error('hub login-as failed', e.code || '', e.message || '');
    send(res, 500, { error: 'Could not sign in as them. Try again.' });
  }
};
