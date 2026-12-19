// node --test tests/   (MGMT tasks assigned to people who aren't managers; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { fromMgmt, mgmtSubsFor } = require('../api/_lib/mgmtview');

const sub = (id, owner, x = {}) => ({ id, title: 'Step ' + id, owner, status: 'todo', done: false, ...x });
const sara = n => n === 'Sara Test';
const task = (x = {}) => ({ id: 'm1', title: 'Quarterly plan', owner: 'Brandy Test', scope: 'assigned',
  subs: [sub('s1', 'Sara Test'), sub('s2', 'Riley Mock'), sub('s3', 'Brandy Test'), sub('s4', 'Sara Test', { done: true })], ...x });

test('which tasks came from Management: read through members, with no personal list', () => {
  assert.equal(fromMgmt(task()), true);
  assert.equal(fromMgmt(task({ list: 'carlos@totalchb.com' })), false, 'a task shared from someone\'s list');
  assert.equal(fromMgmt(task({ scope: 'mgmt' })), false, 'a manager\'s own view of the MGMT tab');
  assert.equal(fromMgmt(task({ scope: 'personal' })), false);
  assert.equal(fromMgmt(null), false);
});

test('a subtask on a MGMT task: only their own subtasks, never other people\'s', () => {
  assert.deepEqual(mgmtSubsFor(task(), sara).map(s => s.id), ['s1', 's4']);
  assert.deepEqual(mgmtSubsFor(task(), n => n === 'Riley Mock').map(s => s.id), ['s2']);
  assert.deepEqual(mgmtSubsFor(task(), () => false), [], 'nobody\'s');
});

test('their own MGMT task: the whole task; anything else is shown as it is', () => {
  assert.deepEqual(mgmtSubsFor(task({ owner: 'Sara Test' }), sara).map(s => s.id), ['s1', 's2', 's3', 's4']);
  assert.deepEqual(mgmtSubsFor(task({ scope: 'mgmt' }), sara).map(s => s.id), ['s1', 's2', 's3', 's4'], 'managers see all of it');
  assert.deepEqual(mgmtSubsFor(task({ list: 'carlos@totalchb.com' }), sara).map(s => s.id), ['s1', 's2', 's3', 's4'], 'shared tasks unchanged');
  assert.deepEqual(mgmtSubsFor(task({ subs: undefined }), sara), []);
});

test('it is the same task: showing it never changes what\'s stored', () => {
  const t = task(), before = JSON.stringify(t);
  mgmtSubsFor(t, sara);
  assert.equal(JSON.stringify(t), before);
});

test('the page keeps an identical copy, and uses it for Personal, Team and the card', () => {
  const cut = s => s.slice(s.indexOf('// MGMT-VIEW-START'), s.indexOf('// MGMT-VIEW-END'));
  const lib = cut(fs.readFileSync(path.join(__dirname, '../api/_lib/mgmtview.js'), 'utf8'));
  const page = fs.readFileSync(path.join(__dirname, '../app/app.dc.html'), 'utf8');
  assert.ok(lib.length > 100); assert.equal(cut(page), lib);
  assert.match(page, /\|\| fromMgmt\(t\); \};/, 'Team: their own department');
  assert.match(page, /const tag = fromMgmt|const tag = fromM \? \['mgmt', 'From Management'\]/, 'labelled From Management');
  assert.match(page, /subs: subsShown\.map/, 'the card lists only the subtasks they may see');
  assert.match(page, /else myCos\.forEach\(co => \{ const id = 'a:tasks:'/, 'Admins read theirs too');
});

test('the rules: anyone else reads and updates only the MGMT tasks they\'re on', () => {
  const rules = fs.readFileSync(path.join(__dirname, '../firebase/firestore.rules'), 'utf8');
  const m = rules.slice(rules.indexOf('match /tasks/{taskId}'), rules.indexOf('match /personal/'));
  assert.match(m, /allow read: if isManager\(\) \|\| onTask\(resource\.data\);/);
  assert.match(m, /allow create: if isManager\(\);/);
  assert.match(m, /allow update: if \(isManager\(\) \|\| \(sharedEdit\(\)/);
  assert.doesNotMatch(m, /allow delete/, 'deletes go through the server');
});
