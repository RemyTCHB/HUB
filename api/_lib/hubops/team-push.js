// POST /api/hub/team-push: after Team Members changes in the hub (Save Changes, Change Name / Email), the page asks the
// hub to tell the connected apps, which save the hub's team as it is now: the Title Commitment & Lien Agent, TC
// Checklist and DISPO OPS. Owner 2026-12-15: the apps' Team Members change only on this push or on Remy's Refresh From
// Hub; no timed refreshes. Only someone who can save Team Members (a Manager or Admin of the hub).
// Each app gets { event: 'team', by, at, people } (people as POST /api/title-agent/team { all: true } answers), signed
// with that app's own shared secret (TITLE_AGENT_SYNC_SECRET, TC_CHECKLIST_SYNC_SECRET, DISPO_OPS_SECRET). An app
// without its secret here is skipped. Addresses can be changed with TITLE_AGENT_ENGINE_URL, TC_CHECKLIST_URL and
// DISPO_OPS_TEAM_URL. Logs counts only.
const { app, team, personKey, send } = require('../hub');
const { teamFor, sign } = require('../titleagent');
const { tcSecret } = require('../tcchecklist');

const trim = u => String(u || '').replace(/\/$/, '');
const targets = (e = process.env) => [
  { key: 'title', label: 'Title Commitment & Lien Agent', secret: e.TITLE_AGENT_SYNC_SECRET,
    url: trim(e.TITLE_AGENT_ENGINE_URL || 'https://title-agent-engine-622792668017.us-east1.run.app') + '/v1/hub/team' },
  { key: 'tc', label: 'TC Checklist', secret: tcSecret(e), url: trim(e.TC_CHECKLIST_URL || 'https://tc.totalchb.com') + '/api/team' },
  { key: 'dispo', label: 'DISPO OPS', secret: e.DISPO_OPS_SECRET || e.DISPO_OPS_SYNC_SECRET,
    url: e.DISPO_OPS_TEAM_URL || 'https://us-central1-dispo-ops.cloudfunctions.net/hubTeam' },
];

/** Sends the team to every app that has its secret here. Returns { [key]: 'ok' | 'off' | 'failed' } and the labels that failed. */
async function pushTeam(by, { fetchImpl = fetch, env = process.env, who } = {}) {
  const t = who || await team();
  const people = teamFor(t.people, t.managers, [], { admins: t.admins, all: true });
  const body = JSON.stringify({ event: 'team', by, at: Date.now(), people });
  const results = {}, failed = [];
  await Promise.all(targets(env).map(async a => {
    if (!a.secret) { results[a.key] = 'off'; return; }
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetchImpl(a.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...sign(a.secret, body) }, body, signal: ctl.signal });
      results[a.key] = r.ok ? 'ok' : 'failed';
      if (!r.ok) console.error(`team-push ${a.key}: status ${r.status}`);
    } catch (e) {
      results[a.key] = 'failed'; console.error(`team-push ${a.key}: ${e && e.name}`);
    } finally { clearTimeout(timer); }
    if (results[a.key] === 'failed') failed.push(a.label);
  }));
  console.log(`team-push: ${people.length} people, ${Object.entries(results).map(([k, v]) => k + ' ' + v).join(', ')}`);
  return { results, failed, people: people.length };
}

const handler = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  let claims;
  try { claims = await app().auth().verifyIdToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')); }
  catch (e) { return send(res, 401, { error: 'Sign in again.' }); }
  try {
    const who = await team(), me = personKey(String(claims.email || '').toLowerCase());
    if (!who.managers.includes(me) && !who.admins.includes(me)) return send(res, 403, { error: 'Only Managers and Admins can change Team Members.' });
    const out = await pushTeam(who.nameOf(me), { who });
    send(res, 200, { ok: !out.failed.length, results: out.results, failed: out.failed });
  } catch (e) {
    console.error('team-push failed', e && e.name);
    send(res, 500, { error: 'The hub could not tell the other apps.' });
  }
};

module.exports = handler;
module.exports.pushTeam = pushTeam;
module.exports.targets = targets;
