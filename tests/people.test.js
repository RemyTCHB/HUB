// node --test tests/   (changing a person's name and email: tasks and checks; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const { renameInTask, badChange, badMove, planMove } = require('../api/_lib/people');

test('owners, subtask owners and members move to the new name and email; history stays', () => {
  const t = { id: 'a', title: 'Deal', owner: 'Will Test', members: ['tchb:will@totalchb.com', 'kpi:will@totalchb.com', 'tchb:sara@totalchb.com'],
    subs: [{ id: 's1', owner: 'Will Test' }, { id: 's2', owner: 'Sara Test' }, { id: 's3', owner: 'Will  Test ' }],
    notes: [{ text: 'hi', by: 'Will Test' }], log: [{ ev: 'done', by: 'Will Test' }], updatedBy: 'Will Test' };
  const n = renameInTask(t, ['Will Test'], 'Nate Test', 'will@totalchb.com', 'nate@totalchb.com');
  assert.equal(n.owner, 'Nate Test');
  assert.deepEqual(n.subs.map(s => s.owner), ['Nate Test', 'Sara Test', 'Will  Test ']);   // only exact names (trimmed)
  assert.deepEqual(n.members, ['kpi:nate@totalchb.com', 'tchb:nate@totalchb.com', 'tchb:sara@totalchb.com']);
  assert.equal(n.notes[0].by, 'Will Test'); assert.equal(n.log[0].by, 'Will Test'); assert.equal(n.updatedBy, 'Will Test');
  assert.equal(renameInTask({ owner: 'Sara Test', subs: [], members: ['tchb:sara@totalchb.com'] }, ['Will Test'], 'Nate Test', 'will@totalchb.com', 'nate@totalchb.com'), null, 'nothing to change');
  assert.equal(renameInTask(n, ['Will Test'], 'Nate Test', 'will@totalchb.com', 'nate@totalchb.com'), null, 'running it twice changes nothing more');
  // a name-only change keeps the email
  const r = renameInTask({ owner: 'Will Test', members: ['tchb:will@totalchb.com'] }, ['Will Test'], 'William Test', 'will@totalchb.com', 'will@totalchb.com');
  assert.deepEqual([r.owner, r.members], ['William Test', ['tchb:will@totalchb.com']]);
});

test('checks before a change', () => {
  const people = { 'will@totalchb.com': { name: 'Will Test' }, 'sara@totalchb.com': { name: 'Sara Test' } };
  const ok = { from: 'will@totalchb.com', to: 'nate@totalchb.com', name: 'Nate Test', people };
  assert.equal(badChange(ok), '');
  assert.match(badChange({ ...ok, from: 'nobody@totalchb.com' }), /isn't in Team Members/);
  assert.match(badChange({ ...ok, to: 'nate@gmail.com' }), /@totalchb\.com/);
  assert.match(badChange({ ...ok, to: 'sara@totalchb.com' }), /already in Team Members/);
  assert.match(badChange({ ...ok, name: '  ' }), /full name/);
  assert.match(badChange({ ...ok, to: 'will@totalchb.com', name: 'Will Test' }), /Nothing to change/);
  assert.equal(badChange({ ...ok, to: 'will@totalchb.com', name: 'William Test' }), '', 'a new name alone is fine');
});

// Move Tasks (api/_lib/hubops/move-tasks.js): made-up people only.
const people = { 'ann@totalchb.com': { name: 'Ann Test' }, 'bea@totalchb.com': { name: 'Bea Test' }, 'cal@totalchb.com': { name: 'Cal Test' } };

test('move tasks: checks before moving', () => {
  assert.equal(badMove({ from: 'zed@totalchb.com', to: 'bea@totalchb.com', people }), 'Pick the person whose tasks move.');
  assert.equal(badMove({ from: 'ann@totalchb.com', to: '', people }), 'Pick who gets the tasks.');
  assert.equal(badMove({ from: 'ann@totalchb.com', to: 'ann@totalchb.com', people }), 'Pick someone else to get the tasks.');
  assert.match(badMove({ from: 'cal@totalchb.com', to: 'bea@totalchb.com', people, locked: ['cal@totalchb.com'] }), /connected app/);
  assert.equal(badMove({ from: 'ann@totalchb.com', to: 'bea@totalchb.com', people, locked: ['cal@totalchb.com'] }), '');
});

test('move tasks: every task and subtask of theirs, open or finished, and their whole list go to the new person', () => {
  const docs = [
    { path: 'personal/ann@totalchb.com/items/t1', id: 't1', data: { id: 't1', title: 'Open', owner: 'Ann Test', done: false, subs: [{ id: 's1', owner: 'Ann Test' }, { id: 's2', owner: 'Cal Test' }], notes: [{ by: 'Ann Test', text: 'x' }] } },
    { path: 'personal/ann@totalchb.com/items/t2', id: 't2', data: { id: 't2', title: 'Finished', owner: 'Ann Test', done: true, status: 'done' } },
    { path: 'personal/ann@totalchb.com/items/dup', id: 'dup', data: { id: 'dup', title: 'Same id as one of Bea\'s', owner: 'Cal Test' } },
    { path: 'personal/bea@totalchb.com/items/dup', id: 'dup', data: { id: 'dup', title: 'Bea\'s own', owner: 'Bea Test' } },
    { path: 'personal/cal@totalchb.com/items/c1', id: 'c1', data: { id: 'c1', title: 'Cal\'s, a subtask is Ann\'s', owner: 'Cal Test', subs: [{ id: 's3', owner: 'Ann Test', done: true }], members: ['tchb:ann@totalchb.com'] } },
    { path: 'tasks/m1', id: 'm1', data: { id: 'm1', title: 'MGMT, not hers', owner: 'Cal Test' } },
  ];
  const plan = planMove(docs, { from: 'ann@totalchb.com', to: 'bea@totalchb.com', oldNames: ['Ann Test'], toName: 'Bea Test' });
  const at = path => (plan.sets.find(x => x.path === path) || {}).data;
  assert.equal(at('personal/bea@totalchb.com/items/t1').owner, 'Bea Test');
  assert.deepEqual(at('personal/bea@totalchb.com/items/t1').subs.map(x => x.owner), ['Bea Test', 'Cal Test']);
  assert.equal(at('personal/bea@totalchb.com/items/t1').notes[0].by, 'Ann Test');   // history keeps the old name
  assert.equal(at('personal/bea@totalchb.com/items/t2').owner, 'Bea Test');          // finished ones too
  assert.equal(at('personal/bea@totalchb.com/items/dup-m').id, 'dup-m');             // an id already in Bea's list
  assert.equal(at('personal/bea@totalchb.com/items/dup'), undefined);                // Bea's own is left alone
  assert.equal(at('personal/cal@totalchb.com/items/c1').subs[0].owner, 'Bea Test');
  assert.deepEqual(at('personal/cal@totalchb.com/items/c1').members, ['tchb:bea@totalchb.com']);
  assert.equal(at('tasks/m1'), undefined);
  assert.deepEqual(plan.deletes.sort(), ['personal/ann@totalchb.com/items/dup', 'personal/ann@totalchb.com/items/t1', 'personal/ann@totalchb.com/items/t2']);
  assert.equal(plan.moved['personal/ann@totalchb.com/items/dup'], 'personal/bea@totalchb.com/items/dup-m');
  assert.equal(plan.changed, 3);
});

test('move tasks: the endpoint is Remy only and the button is wired', () => {
  const fs = require('node:fs'), path = require('node:path');
  const op = fs.readFileSync(path.join(__dirname, '../api/_lib/hubops/move-tasks.js'), 'utf8');
  assert.match(op, /!== ADMIN \|\| claims\.imp\) return send\(res, 403/);
  assert.match(fs.readFileSync(path.join(__dirname, '../api/hub/[op].js'), 'utf8'), /'move-tasks': \(\) => require\('\.\.\/_lib\/hubops\/move-tasks'\)/);
  const page = fs.readFileSync(path.join(__dirname, '../app/app.dc.html'), 'utf8');
  assert.match(page, /sc-camel-on-click="\{\{ pr\.onMove \}\}"/);
  assert.match(page, /fetch\('\/api\/hub\/move-tasks'/);
});
