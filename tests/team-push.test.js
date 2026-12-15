// Team Members push to the connected apps (owner 2026-12-15: no timed refreshes; the hub tells the apps).
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const push = require('../api/_lib/hubops/team-push');

const who = {
  people: { 'boss@totalchb.com': { name: 'Boss Sample' }, 'ada@totalchb.com': { name: 'Ada Sample', dept: 'TC' }, 'moe@totalchb.com': { name: 'Moe Sample', dept: 'DISPO' } },
  managers: ['boss@totalchb.com'], admins: ['ada@totalchb.com'],
};

test('targets: the three apps, with their own secrets and addresses', () => {
  const t = push.targets({ TITLE_AGENT_SYNC_SECRET: 'a', TC_CHECKLIST_SYNC_SECRET: 'b', DISPO_OPS_SECRET: 'c', TC_CHECKLIST_URL: 'https://tc.example/' });
  assert.deepStrictEqual(t.map(x => [x.key, x.secret]), [['title', 'a'], ['tc', 'b'], ['dispo', 'c']]);
  assert.strictEqual(t[0].url.endsWith('/v1/hub/team'), true);
  assert.strictEqual(t[1].url, 'https://tc.example/api/team');
  assert.strictEqual(t[2].url, 'https://us-central1-dispo-ops.cloudfunctions.net/hubTeam');
});

test('pushTeam: signs the whole team for each app, skips an app without its secret, reports failures', async () => {
  const calls = [];
  const fetchImpl = async (url, o) => {
    calls.push({ url, o });
    return { ok: !url.includes('hubTeam'), status: url.includes('hubTeam') ? 500 : 200, json: async () => ({ error: 'Could not save the team.' }) };
  };
  const env = { TITLE_AGENT_SYNC_SECRET: 'title-secret', DISPO_OPS_SECRET: 'dispo-secret' };
  const out = await push.pushTeam('Boss Sample', { fetchImpl, env, who });
  assert.deepStrictEqual(out.results, { title: 'ok', tc: 'off', dispo: 'failed' });
  assert.deepStrictEqual(out.failed, ['DISPO OPS']);
  assert.deepStrictEqual(out.why, { 'DISPO OPS': 'Could not save the team. (status 500)' });
  assert.strictEqual(calls.length, 2);
  const c = calls.find(x => x.url.endsWith('/v1/hub/team'));
  const body = JSON.parse(c.o.body);
  assert.strictEqual(body.event, 'team'); assert.strictEqual(body.by, 'Boss Sample');
  assert.deepStrictEqual(body.people.map(p => [p.email, p.role]).sort(),
    [['ada@totalchb.com', 'admin'], ['boss@totalchb.com', 'manager'], ['moe@totalchb.com', 'member']]);
  const ts = c.o.headers['X-Hub-Timestamp'];
  const want = 'sha256=' + crypto.createHmac('sha256', 'title-secret').update(ts + '.' + c.o.body).digest('hex');
  assert.strictEqual(c.o.headers['X-Hub-Signature'], want);
});

test('pushTeam: an unreachable app counts as failed, the others still go', async () => {
  const fetchImpl = async url => { if (url.includes('tc.totalchb.com')) throw Object.assign(new Error('x'), { name: 'TypeError' }); return { ok: true, status: 200 }; };
  const out = await push.pushTeam('Boss Sample', { fetchImpl, env: { TITLE_AGENT_SYNC_SECRET: 'a', TC_CHECKLIST_SYNC_SECRET: 'b', DISPO_OPS_SECRET: 'c' }, who });
  assert.deepStrictEqual(out.results, { title: 'ok', tc: 'failed', dispo: 'ok' });
  assert.deepStrictEqual(out.failed, ['TC Checklist']);
  assert.deepStrictEqual(out.why, { 'TC Checklist': 'it could not be reached' });
});

test('pushTeam: a secret that does not match says so', async () => {
  const fetchImpl = async url => url.includes('tc.totalchb.com') ? { ok: false, status: 401, json: async () => ({ error: 'Bad signature.' }) } : { ok: true, status: 200 };
  const out = await push.pushTeam('Boss Sample', { fetchImpl, env: { TITLE_AGENT_SYNC_SECRET: 'a', TC_CHECKLIST_SYNC_SECRET: 'b', DISPO_OPS_SECRET: 'c' }, who });
  assert.deepStrictEqual(out.why, { 'TC Checklist': 'its sync secret does not match the hub\'s (status 401)' });
});
