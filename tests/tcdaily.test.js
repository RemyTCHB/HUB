// node --test tests/   (TC DAILY: the TC meeting's twin of DISPO DAILY, with its own key, ids and list; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const LIB = require('../api/_lib/dispodaily');
const { KINDS, dailyOf, seesDaily } = require('../api/_lib/dailies');
const TC = LIB.forKind('tc'), DD = LIB.forKind('dispo');

const people = { 'tina@totalchb.com': 'Tina Test', 'monz@totalchb.com': 'Monz Test' };
const nameOf = e => people[e] || '';
const NOW = Date.UTC(2026, 11, 16, 15);
const meeting = (lib, found, open, items) => lib.applyMeeting(found, open, items, { now: NOW, date: '2026-12-16', nameOf, by: lib.APP });

test('TC DAILY: its own name, tag, task ids and meeting note; DISPO DAILY unchanged', () => {
  assert.equal(TC.APP, 'TC DAILY'); assert.equal(TC.EXT, 'tc-daily');
  assert.equal(DD.APP, 'DISPO DAILY'); assert.equal(LIB.APP, 'DISPO DAILY', 'the module itself stays DISPO DAILY');
  assert.equal(TC.titleFor('2026-12-16'), 'TC DAILY - Wed 12/16/2026');
  assert.match(TC.taskIdOf('tc-20261216-01'), /^tcd-[0-9a-f]{12}$/);
  assert.match(DD.taskIdOf('tc-20261216-01'), /^dd-[0-9a-f]{12}$/);
  assert.notEqual(TC.taskIdOf('x-1'), DD.taskIdOf('x-1'), 'the same bot id never lands on the other daily\'s task');
  assert.equal(TC.dateNote('2026-12-16'), 'Added from the TC meeting on Wed 12/16/2026');
  assert.equal(TC.isDateNote({ text: 'Added on 12/16/2026 from the TC meeting' }), true);
  assert.equal(TC.isDateNote({ text: 'Order the payoff from the TC desk' }), false);
});

test('TC DAILY: a meeting makes one task per item tagged TC DAILY, no urgency, duplicates answered', () => {
  const r = meeting(TC, {}, [], [{ id: 'tc-20261216-01', title: '88 Example Rd - Order the payoff letter', assignee: 'tina@totalchb.com', urgency: 'urgent-important' },
    { id: 'tc-20261216-02', title: '88 example rd - order the payoff letter.', assignee: 'tina@totalchb.com' }]);
  const [a] = r.results.map(x => x.task);
  assert.equal(a.source, 'TC DAILY'); assert.equal(a.owner, 'Tina Test'); assert.equal('urg' in a, false);
  assert.deepEqual(a.ext, { app: 'tc-daily', item: 'tc-20261216-01', date: '2026-12-16' });
  assert.deepEqual(r.results.map(x => x.duplicate), ['', 'tc-20261216-01']);
  assert.equal(TC.itemIdOf(a), 'tc-20261216-01');
  // a DISPO DAILY open item never makes a TC one a duplicate
  const dispo = meeting(DD, {}, [], [{ id: 'dd-1', title: 'Call the seller', assignee: 'tina@totalchb.com' }]).results[0].task;
  assert.equal(meeting(TC, {}, [], [{ id: 'tc-9', title: 'Call the seller', assignee: 'tina@totalchb.com' }]).results[0].task.source, 'TC DAILY');
  assert.equal(dispo.source, 'DISPO DAILY');
});

test('TC DAILY: the report counts the day\'s items without the cancelled ones', () => {
  const t = id => meeting(TC, {}, [], [{ id, title: id, assignee: 'tina@totalchb.com' }]).results[0].task;
  const view = x => ({ id: TC.itemIdOf(x), status: TC.statusOf(x) });
  const r = TC.report([t('a'), { ...t('b'), status: 'done', done: true }, { ...t('c'), status: 'cancelled' }], '2026-12-16', view);
  assert.equal(r.today.assigned, 2); assert.equal(r.today.done, 1); assert.equal(r.today.percent, 50);
});

test('the two dailies: which a task belongs to, and who sees it', () => {
  assert.equal(dailyOf({ source: 'TC DAILY' }), KINDS.tc); assert.equal(dailyOf({ source: 'DISPO DAILY' }), KINDS.dispo);
  assert.equal(dailyOf({ source: 'DISPO OPS' }), null); assert.equal(dailyOf({}), null);
  assert.equal(seesDaily({ sees: ['TC'] }, KINDS.tc), true); assert.equal(seesDaily({ sees: ['TC'] }, KINDS.dispo), false);
  assert.equal(seesDaily({ sees: [], dept: 'TC' }, KINDS.tc), true, 'no Sees set: their department counts');
  assert.equal(seesDaily({ sees: ['DISPO'], dept: 'TC' }, KINDS.tc), false, 'Sees set: only what it lists');
  assert.equal(KINDS.tc.secret, 'TC_DAILY_SECRET'); assert.notEqual(KINDS.tc.changes, KINDS.dispo.changes);
  assert.notEqual(KINDS.tc.link, KINDS.dispo.link);
});

// The endpoint: each daily opens only with its own key. The hub's team is stubbed; `team` reads nothing else.
test('the keys: the TC key opens only TC DAILY, the DISPO key only DISPO DAILY, equal keys open neither', async () => {
  const hub = require('../api/_lib/hub');
  const realTeam = hub.team;
  hub.team = async () => ({ people: { 'tina@totalchb.com': { name: 'Tina Test', dept: 'TC' } }, managers: [], admins: [], nameOf: e => e === 'tina@totalchb.com' ? 'Tina Test' : e, keyOfName: () => '' });
  delete require.cache[require.resolve('../api/dispo-daily')];
  const handler = require('../api/dispo-daily');
  const call = async (url, key) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
    await handler({ method: 'GET', url, headers: key ? { authorization: 'Bearer ' + key } : {} }, res);
    return [res.statusCode, JSON.parse(res.body || '{}')];
  };
  const old = { d: process.env.DISPO_DAILY_SECRET, t: process.env.TC_DAILY_SECRET };
  try {
    process.env.DISPO_DAILY_SECRET = 'dispo-key-test'; process.env.TC_DAILY_SECRET = 'tc-key-test';
    assert.equal((await call('/api/tc-daily/team', 'tc-key-test'))[0], 200);
    assert.equal((await call('/api/dispo-daily?daily=tc&action=team', 'tc-key-test'))[0], 200, 'the rewritten address is TC too');
    assert.equal((await call('/api/tc-daily/team', 'dispo-key-test'))[0], 401, 'the DISPO key does not open TC DAILY');
    assert.equal((await call('/api/dispo-daily?daily=tc&action=team', 'dispo-key-test'))[0], 401);
    assert.equal((await call('/api/dispo-daily/team', 'tc-key-test'))[0], 401, 'the TC key does not open DISPO DAILY');
    assert.equal((await call('/api/dispo-daily/team', 'dispo-key-test'))[0], 200);
    assert.equal((await call('/api/tc-daily/team'))[0], 401);
    const [code, body] = await call('/api/tc-daily/team', 'tc-key-test');
    assert.equal(code, 200); assert.deepEqual(body.people.map(p => p.department), ['TC']);
    process.env.TC_DAILY_SECRET = 'dispo-key-test';
    assert.equal((await call('/api/tc-daily/team', 'dispo-key-test'))[0], 503, 'equal keys: refused');
    assert.equal((await call('/api/dispo-daily/team', 'dispo-key-test'))[0], 503);
    delete process.env.TC_DAILY_SECRET;
    const [c2, b2] = await call('/api/tc-daily/team', 'tc-key-test');
    assert.equal(c2, 503); assert.match(b2.error, /TC_DAILY_SECRET/);
    assert.equal((await call('/api/dispo-daily/team', 'dispo-key-test'))[0], 200, 'DISPO DAILY works without TC DAILY set up');
  } finally {
    hub.team = realTeam;
    for (const [k, v] of [['DISPO_DAILY_SECRET', old.d], ['TC_DAILY_SECRET', old.t]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('the stores: TC DAILY in Monz\'s list with its own links and changes log', () => {
  const STORE = require('../api/_lib/ddstore');
  const tc = STORE.forKind('tc'), dd = STORE.forKind('dispo');
  const old = process.env.HUB_TC_DAILY_OWNER; delete process.env.HUB_TC_DAILY_OWNER;
  try {
    assert.equal(tc.ownerKey(), require('../api/_lib/hub').personKey('monz@totalchb.com'));
    assert.equal(dd.ownerKey(), require('../api/_lib/hub').personKey('carlos@totalchb.com'));
    assert.equal(tc.KIND.changes, 'tcDailyChanges'); assert.equal(dd.KIND.changes, 'dispoDailyChanges');
    assert.equal(STORE.KIND, dd.KIND, 'the module itself stays DISPO DAILY');
  } finally { if (old !== undefined) process.env.HUB_TC_DAILY_OWNER = old; }
});
