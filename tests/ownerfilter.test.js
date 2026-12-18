// node --test tests/   (the owner filter picks several people at once; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { OF_NONE, ofList, ofMatch, ofSubHit, ofSubsFor, ofToggle, ofToggleGroup, ofGroupState, ofLabel } = require('../api/_lib/ownerfilter');

const sub = (id, owner, x = {}) => ({ id, title: 'Step ' + id, owner, done: false, ...x });
const t1 = { id: 't1', owner: 'Ada Test', subs: [] };
const t2 = { id: 't2', owner: 'Ben Mock', subs: [sub('a', 'Cy Sample'), sub('b', 'Ben Mock')] };
const t3 = { id: 't3', owner: '', subs: [] };
const t4 = { id: 't4', owner: 'Dee Demo', subs: [sub('c', ''), sub('d', 'Dee Demo')] };
const all = [t1, t2, t3, t4];
const ids = sel => all.filter(t => ofMatch(t, sel)).map(t => t.id);

test('nothing picked shows everything; a single string still works', () => {
  assert.deepEqual(ids([]), ['t1', 't2', 't3', 't4']);
  assert.deepEqual(ids(''), ['t1', 't2', 't3', 't4']);
  assert.deepEqual(ids('Ada Test'), ['t1']);
  assert.deepEqual(ofList(undefined), []);
});

test('tasks owned by ANY picked person, by the task or one of its subtasks', () => {
  assert.deepEqual(ids(['Ada Test', 'Cy Sample']), ['t1', 't2']);
  assert.deepEqual(ids(['Cy Sample']), ['t2'], 'a subtask owner finds the task');
  assert.deepEqual(ids(['Nobody Here']), []);
});

test('No Owner: a task with no owner, or a subtask with none', () => {
  assert.deepEqual(ids([OF_NONE]), ['t3', 't4']);
  assert.deepEqual(ids([OF_NONE, 'Ada Test']), ['t1', 't3', 't4']);
  assert.equal(ofSubHit(sub('x', '  '), [OF_NONE]), true);
  assert.equal(ofSubHit(sub('x', 'Ada Test'), [OF_NONE]), false);
  assert.equal(ofSubHit(sub('x', 'Ada Test'), []), false, 'nothing picked highlights nothing');
});

test('which subtasks count toward the done header', () => {
  assert.deepEqual(ofSubsFor(t2, []).map(s => s.id), ['a', 'b']);
  assert.deepEqual(ofSubsFor(t2, ['Ben Mock']).map(s => s.id), ['a', 'b'], 'the task owner: the whole task');
  assert.deepEqual(ofSubsFor(t2, ['Cy Sample']).map(s => s.id), ['a'], 'someone else\'s task: only their subtasks');
  assert.deepEqual(ofSubsFor(t4, [OF_NONE]).map(s => s.id), ['c']);
});

test('ticking people and whole departments', () => {
  assert.deepEqual(ofToggle([], 'Ada Test'), ['Ada Test']);
  assert.deepEqual(ofToggle(['Ada Test', 'Ben Mock'], 'Ada Test'), ['Ben Mock']);
  const tc = ['Ada Test', 'Ben Mock'];
  assert.deepEqual(ofToggleGroup(['Cy Sample'], tc), ['Cy Sample', 'Ada Test', 'Ben Mock'], 'picks everyone in it');
  assert.deepEqual(ofToggleGroup(['Ada Test'], tc), ['Ada Test', 'Ben Mock'], 'some picked: picks the rest');
  assert.deepEqual(ofToggleGroup(['Ada Test', 'Ben Mock', 'Cy Sample'], tc), ['Cy Sample'], 'all picked: clears them');
  assert.equal(ofGroupState([], tc), 'none');
  assert.equal(ofGroupState(['Ada Test'], tc), 'some');
  assert.equal(ofGroupState(['Ben Mock', 'Ada Test'], tc), 'all');
});

test('the button says what is picked', () => {
  const groups = [['TC', ['Ada Test', 'Ben Mock', 'Cy Sample', 'Dee Demo']], ['DISPO', ['Eve Fake']]];
  assert.equal(ofLabel([], groups), 'All Owners');
  assert.equal(ofLabel(['Ada Test'], groups), 'Ada Test');
  assert.equal(ofLabel([OF_NONE], groups), 'No Owner');
  assert.equal(ofLabel(['Dee Demo', 'Cy Sample', 'Ben Mock', 'Ada Test'], groups), 'TC (4)');
  assert.equal(ofLabel(['Eve Fake'], groups), 'Eve Fake', 'one person is their name, even alone in a department');
  assert.equal(ofLabel(['Ada Test', 'Ben Mock', 'Eve Fake'], groups), '3 owners');
  assert.equal(ofLabel(['Ada Test', OF_NONE], groups), '2 owners');
});

const page = fs.readFileSync(path.join(__dirname, '..', 'app', 'app.dc.html'), 'utf8');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b) + b.length);

test('the page keeps the same owner filter code', () => {
  const lib = fs.readFileSync(path.join(__dirname, '..', 'api', '_lib', 'ownerfilter.js'), 'utf8');
  const A = '// OWNER-FILTER-START', B = '// OWNER-FILTER-END';
  assert.ok(page.includes(A) && page.includes(B));
  assert.equal(between(page, A, B), between(lib, A, B));
  assert.match(page, /const OF_NONE = '\\u0000none';/);
  assert.match(page, /const NO_OWNER = '\\u0000none';/, 'No Owner is the same value on both');
});

test('the page uses it for the list, the counts and the header, and keeps it across tabs', () => {
  assert.match(page, /const ownerMatch = t => ofMatch\(t, ownerSel\)/);
  assert.match(page, /const ownTasks = ownerSel\.length \? tasks\.filter\(ownerMatch\) : tasks;/);
  assert.match(page, /ownTasks\.forEach\(t => counts\[statusOf\(t\)\]\+\+\)/, 'status counts follow the filter');
  assert.match(page, /tasksTotal: ownTasks\.filter/, 'the X/Y done header follows the filter');
  assert.match(page, /ownerFilterLabel: ofLabel\(ownerSel, ownerGroups\)/);
  assert.doesNotMatch(page, /ddTab: k, ownerFilter: ''/, 'DISPO / TC DAILY tabs keep the pick');
  assert.doesNotMatch(page, /dept: d, ownerFilter: ''/, 'department tabs keep the pick');
  assert.match(page, /role="\{\{ m\.role \}\}" aria-checked="\{\{ m\.ariaChecked \}\}"/, 'checkboxes are announced');
});
