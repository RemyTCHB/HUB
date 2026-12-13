// node --test tests/   (changing a person's name and email: tasks and checks; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const { renameInTask, badChange } = require('../api/_lib/people');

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
