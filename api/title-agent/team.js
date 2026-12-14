// POST /api/title-agent/team: an app asks who is on the team (signed with the shared secret). Body {} gives the Managers
// and the TC department (the Title Commitment Agent); {"depts": ["TC", "DISPO"]} adds those departments (TC Checklist).
// Answers name, email, role, dept, photo from the team directory. {"all": true} gives the whole team as the hub's Team
// Members shows it (Managers, Admins, every department), with role 'admin', sees, deptView and order.
// Signed with TITLE_AGENT_SYNC_SECRET (the agent), TC Checklist's own secret (TC_CHECKLIST_SYNC_SECRET or
// TC_CHECKLIST_SECRET) or Dispo Ops' own secret (DISPO_OPS_SECRET). Here those two open only this read-only list, not
// the task sync or the Title Agent's passwords.
const { teamFor, deptsFrom, verify } = require('../_lib/titleagent');
const { rawBody, team, send } = require('../_lib/hub');
const { tcSecret } = require('../_lib/tcchecklist');

const appSecrets = (e = process.env) => [e.TITLE_AGENT_SYNC_SECRET, tcSecret(e), e.DISPO_OPS_SECRET, e.HEAT_MAP_SECRET].filter(Boolean);

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const body = await rawBody(req), secrets = appSecrets();
  if (!secrets.length) return send(res, 503, { error: 'The hub is not set up for connected apps yet.' });
  if (!secrets.some(s => verify(s, body, req.headers['x-hub-timestamp'], req.headers['x-hub-signature']))) return send(res, 401, { error: 'Bad signature.' });
  let ask; try { ask = JSON.parse(body) || {}; } catch (e) { return send(res, 400, { error: 'Not JSON.' }); }
  const depts = deptsFrom(ask.depts);
  try {
    const all = ask.all === true, who = await team(), people = teamFor(who.people, who.managers, depts, { admins: who.admins, all });
    console.log(`title-agent team: ${people.length} people${all ? ' (all)' : ' in ' + depts.join('+')}`);
    send(res, 200, { people });
  } catch (e) {
    console.error('title-agent team failed', e);
    send(res, 500, { error: 'The hub could not read the team directory.' });
  }
};
