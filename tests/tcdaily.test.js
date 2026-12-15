// node --test tests/   (TC DAILY, owner 2026-12-15: the DISPO DAILY bot's copy for the TC meetings; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const DDLIB = require('../api/_lib/dispodaily');
const TC = DDLIB.TC;
const { deleteRule } = require('../api/_lib/deletes');
const { personDigest, digestEmail } = require('../api/_lib/digest');
const { handler } = require('../api/_lib/dailyapi');

const people = { 'grace@totalchb.com': 'Grace Test', 'monz@totalchb.com': 'Monz Test' };
const nameOf = e => people[e] || '';
const NOW = Date.UTC(2026, 11, 15, 15);

test('TC DAILY items: their own tag, link and ids, apart from DISPO DAILY', () => {
  assert.equal(TC.APP, 'TC DAILY'); assert.equal(TC.EXT, 'tc-daily');
  assert.equal(TC.titleFor('2026-12-15'), 'TC DAILY - Tue 12/15/2026');
  assert.equal(TC.dateNote('2026-12-15'), 'Added from the TC meeting on Tue 12/15/2026');
  assert.ok(TC.taskIdOf('x-1').startsWith('tcd-')); assert.ok(DDLIB.taskIdOf('x-1').startsWith('dd-'));
  assert.notEqual(TC.taskIdOf('x-1').slice(4), '');
  const r = TC.applyMeeting({}, [], [{ id: 'tc-20261215-01', title: '5965 Clinton Rd - Send the amendment to the title company', assignee: 'grace@totalchb.com', due: '2026-12-16', note: 'Added from the TC meeting' }],
    { now: NOW, date: '2026-12-15', nameOf, by: TC.APP });
  const t = r.results[0].task;
  assert.equal(t.source, 'TC DAILY'); assert.equal(t.owner, 'Grace Test'); assert.equal(t.createdBy, 'TC DAILY');
  assert.deepEqual(t.ext, { app: 'tc-daily', item: 'tc-20261215-01', date: '2026-12-15' });
  assert.deepEqual(t.notes, [], 'a note that only says when it was added is dropped');
  assert.equal(TC.itemIdOf(t), 'tc-20261215-01');
  assert.equal(DDLIB.itemIdOf(t).startsWith('hub-'), true, 'DISPO DAILY does not claim a TC DAILY item');
  // the same item twice for the same person is a duplicate
  const again = TC.applyMeeting({}, [t], [{ id: 'tc-20261215-09', title: '5965 Clinton Rd - send the amendment to the title company!', assignee: 'grace@totalchb.com' }],
    { now: NOW, date: '2026-12-15', nameOf, by: TC.APP });
  assert.equal(again.results[0].duplicate, 'tc-20261215-01');
});

test('TC DAILY tasks: anyone whose Sees has TC deletes them with a confirm', () => {
  const P = { 'grace@totalchb.com': { name: 'Grace Test', role: 'member', dept: 'TC', sees: ['TC'], deptView: false },
    'moe@totalchb.com': { name: 'Moe Test', role: 'member', dept: 'DISPO', sees: ['DISPO'], deptView: false } };
  const keyOfName = n => Object.keys(P).find(k => P[k].name === n) || '';
  const r = (me, source) => deleteRule({ me, kind: 'task', list: 'monz@totalchb.com', task: { subs: [], members: [], source, owner: 'Grace Test' },
    people: P, managers: ['brandy@totalchb.com', 'systems@totalchb.com'], keyOfName, hasOwnPassword: false });
  assert.deepEqual(r('grace@totalchb.com', 'TC DAILY'), { need: 'confirm' });
  assert.deepEqual(r('moe@totalchb.com', 'TC DAILY'), { refuse: 'You can\'t see this task.' });
  assert.deepEqual(r('grace@totalchb.com', 'DISPO DAILY'), { refuse: 'You can\'t see this task.' });
});

test('the 8 AM email: TC DAILY items get their own section, after DISPO DAILY', () => {
  const P = { 'sam@totalchb.com': { name: 'Sam Test' } };
  const keyOfName = n => Object.keys(P).find(k => P[k].name === n) || '';
  const tasks = [
    { id: 'a', title: '1 Main St - Call the seller', list: 'carlos@totalchb.com', owner: 'Sam Test', source: 'DISPO DAILY', subs: [], status: 'todo', done: false },
    { id: 'b', title: '2 Oak Ave - Order the payoff', list: 'monz@totalchb.com', owner: 'Sam Test', source: 'TC DAILY', subs: [], status: 'todo', done: false }];
  const d = personDigest({ key: 'sam@totalchb.com', tasks, keyOfName, nameOf: k => (P[k] && P[k].name) || k, now: Date.UTC(2026, 11, 15, 13, 5) });
  const { html } = digestEmail(d, { first: 'Sam', now: Date.UTC(2026, 11, 15, 13, 5) });
  const at = s => html.indexOf(s);
  assert.ok(at('>DISPO DAILY<') > 0 && at('>TC DAILY<') > at('>DISPO DAILY<') && at('2 Oak Ave') > at('>TC DAILY<'));
});

// A request as Vercel gives it, and an answer we can read.
const call = async (which, url, headers = {}) => {
  const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
  await handler(which)({ method: 'GET', url, headers, body: '' }, res);
  return { code: res.statusCode, body: JSON.parse(res.body) };
};

test('/api/tc-daily: its own key, apart from DISPO DAILY', async () => {
  const keep = { tc: process.env.TC_DAILY_SECRET, dd: process.env.DISPO_DAILY_SECRET };
  try {
    delete process.env.TC_DAILY_SECRET; process.env.DISPO_DAILY_SECRET = 'dispo-key';
    const none = await call('TC', '/api/tc-daily/open', { authorization: 'Bearer dispo-key' });
    assert.equal(none.code, 503); assert.match(none.body.error, /TC_DAILY_SECRET/);
    process.env.TC_DAILY_SECRET = 'tc-key';
    assert.equal((await call('TC', '/api/tc-daily/open', { authorization: 'Bearer dispo-key' })).code, 401, 'the DISPO key does not open TC DAILY');
    assert.equal((await call('DISPO', '/api/dispo-daily/open', { authorization: 'Bearer tc-key' })).code, 401, 'nor the other way round');
    const bad = await call('TC', '/api/tc-daily/nothing', { 'x-api-key': 'tc-key' });
    assert.equal(bad.code, 400); assert.match(bad.body.error, /^action must be/);
    // the action comes from TC DAILY's own address only
    assert.equal((await call('TC', '/api/dispo-daily/open', { 'x-api-key': 'tc-key' })).code, 400);
  } finally {
    for (const [k, v] of [['TC_DAILY_SECRET', keep.tc], ['DISPO_DAILY_SECRET', keep.dd]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
