// node --test tests/   (DISPO DAILY: the Grok bot's meetings, its changes and the hub's changes back; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const DD = require('../api/_lib/dispodaily');

const people = { 'sara@totalchb.com': 'Sara Test', 'carlos@totalchb.com': 'Carlos Test', 'monz@totalchb.com': 'Monz Test' };
const nameOf = e => people[e] || '';
const emailOf = n => Object.keys(people).find(k => people[k] === n) || '';
const NOW = Date.UTC(2026, 10, 30, 15);
const meeting = (task, items, x = {}) => DD.applyMeeting(task, items, { now: NOW, date: '2026-11-30', owner: 'Carlos Test', nameOf, by: DD.APP, ...x });
const link = (sub, task) => ({ item: DD.itemIdOf(sub), task: task.id, date: '2026-11-30', last: DD.stateOf(sub, emailOf), removed: false });

test('the task name, and due dates in Eastern time', () => {
  assert.equal(DD.titleFor('2026-11-30'), 'DISPO DAILY - Mon 11/30/2026');
  assert.equal(DD.dueMs('2026-12-02'), Date.UTC(2026, 11, 2, 22));          // 5:00 PM EST
  assert.equal(DD.dueMs('2026-07-02'), Date.UTC(2026, 6, 2, 21));           // 5:00 PM EDT
  assert.equal(DD.dueMs('2026-12-02T09:30:00-05:00'), Date.UTC(2026, 11, 2, 14, 30));
  assert.equal(DD.dueMs('soon'), null);
  assert.equal(DD.badItem({ id: 'a b', title: 'x' }, true).startsWith('id:'), true);
  assert.equal(DD.badItem({ id: 'g-1', title: 'x', assignee: 'sara' }), 'g-1: assignee must be an email');
  assert.equal(DD.badItem({ id: 'g-1', title: 'x', status: 'finished' }), 'g-1: status must be open, done or cancelled');
  assert.equal(DD.badItem({ id: 'g-1', title: 'Send comps', assignee: 'sara@totalchb.com', due: '2026-12-02' }, true), '');
});

test('a meeting makes one MGMT task tagged DISPO DAILY, one subtask per action item, owned by the right person', () => {
  const r = meeting(null, [{ id: 'g-1', title: 'Send comps to the buyer', assignee: 'sara@totalchb.com', due: '2026-12-02', note: 'Buyer asked twice' },
    { id: 'g-2', title: 'Order the title search', assignee: 'monz@totalchb.com' }, { id: 'g-3', title: 'Call the seller', assignee: 'nobody@totalchb.com' }]);
  const t = r.task;
  assert.equal(r.created, true); assert.equal(t.id, 'dd-2026-11-30'); assert.equal(t.title, 'DISPO DAILY - Mon 11/30/2026');
  assert.equal(t.source, 'DISPO DAILY'); assert.equal(t.owner, 'Carlos Test'); assert.equal(t.company, 'tchb');
  assert.deepEqual(t.subs.map(s => [s.title, s.owner, s.status]), [['Send comps to the buyer', 'Sara Test', 'todo'], ['Order the title search', 'Monz Test', 'todo'], ['Call the seller', '', 'todo']]);
  assert.equal(t.subs[0].due, Date.UTC(2026, 11, 2, 22)); assert.equal(t.subs[0].notes[0].text, 'Buyer asked twice');
  assert.deepEqual(r.unmatched, ['nobody@totalchb.com']);
  // sending the same day again adds new items and updates the ones it already knows; nothing is duplicated
  const again = meeting(t, [{ id: 'g-1', title: 'Send comps to the buyer today' }, { id: 'g-4', title: 'Book the photographer', assignee: 'carlos@totalchb.com' }]);
  assert.equal(again.created, false);
  assert.deepEqual(again.task.subs.map(s => s.title), ['Send comps to the buyer today', 'Order the title search', 'Call the seller', 'Book the photographer']);
  assert.equal(again.task.subs[0].owner, 'Sara Test');                     // left out = unchanged
});

test('Grok marks items done or reopened for the person who told it; the task finishes when every item is done', () => {
  let t = meeting(null, [{ id: 'g-1', title: 'A', assignee: 'sara@totalchb.com' }, { id: 'g-2', title: 'B', assignee: 'sara@totalchb.com' }]).task;
  let r = DD.applyUpdates(t, [{ id: 'g-1', status: 'done' }], { now: NOW + 1000, nameOf, by: 'Sara Test (via Grok)' });
  const s = r.task.subs[0];
  assert.equal(s.done, true); assert.equal(s.status, 'done'); assert.equal(s.doneAt, NOW + 1000); assert.equal(s.by, 'Sara Test (via Grok)');
  assert.ok(r.task.log.some(e => e.ev === 'done' && e.sid === s.id && e.by === 'Sara Test (via Grok)')); assert.equal(r.task.done, false);
  r = DD.applyUpdates(r.task, [{ id: 'g-2', status: 'done' }], { now: NOW + 2000, nameOf, by: 'Sara Test (via Grok)' });
  assert.equal(r.task.done, true);
  r = DD.applyUpdates(r.task, [{ id: 'g-1', status: 'open' }, { id: 'g-9', status: 'done' }], { now: NOW + 3000, nameOf, by: 'Sara Test (via Grok)' });
  assert.equal(r.task.subs[0].done, false); assert.equal(r.task.subs[0].status, 'todo'); assert.equal(r.task.done, false);
  assert.equal(r.results[1].sub, null);                                     // not in this task
  t = DD.applyUpdates(r.task, [{ id: 'g-2', status: 'cancelled' }, { id: 'g-1', assignee: 'monz@totalchb.com', due: '2026-12-03', title: 'A2' }], { now: NOW + 4000, nameOf, by: DD.APP }).task;
  assert.equal(t.subs[1].status, 'cancelled'); assert.deepEqual([t.subs[0].owner, t.subs[0].title, t.subs[0].due], ['Monz Test', 'A2', Date.UTC(2026, 11, 3, 22)]);
});

test('changes for Grok: ticks, edits, new and removed items in the hub; nothing Grok already knows', () => {
  const t = meeting(null, [{ id: 'g-1', title: 'A', assignee: 'sara@totalchb.com' }, { id: 'g-2', title: 'B', assignee: 'monz@totalchb.com' },
    { id: 'g-3', title: 'C', assignee: 'sara@totalchb.com' }]).task;
  const links = Object.fromEntries(t.subs.map(s => [DD.itemIdOf(s), link(s, t)]));
  assert.deepEqual(DD.diffChanges([t], links, emailOf, NOW), [], 'nothing changed since Grok sent it');
  // in the hub: Sara ticks A, someone re-dates B, removes C and adds a new item
  const hub = JSON.parse(JSON.stringify(t));
  hub.subs[0] = { ...hub.subs[0], done: true, status: 'done', by: 'Sara Test', at: NOW + 5000 };
  hub.subs[1] = { ...hub.subs[1], due: Date.UTC(2026, 11, 4, 22), by: 'Carlos Test', at: NOW + 6000 };
  hub.subs.splice(2, 1);
  hub.subs.push({ id: 'i42', title: 'D', owner: 'Carlos Test', status: 'todo', done: false, by: 'Carlos Test', at: NOW + 7000 });
  const ch = DD.diffChanges([hub], links, emailOf, NOW + 8000).map(x => x.change);
  assert.deepEqual(ch.map(c => [c.id, c.status, c.removed, c.new, c.changedBy]), [
    ['g-1', 'done', false, false, 'Sara Test'], ['g-2', 'open', false, false, 'Carlos Test'], ['hub-i42', 'open', false, true, 'Carlos Test'], ['g-3', 'cancelled', true, false, '']]);
  assert.equal(ch[0].assignee, 'sara@totalchb.com'); assert.equal(ch[1].due, '2026-12-04T22:00:00.000Z'); assert.equal(ch[0].task, 'DISPO DAILY - Mon 11/30/2026');
  // once reported (the links updated), the same state isn't reported again
  const next = Object.fromEntries(DD.diffChanges([hub], links, emailOf, NOW + 8000).map(x => [x.id, x.link]));
  assert.deepEqual(DD.diffChanges([hub], { ...links, ...next }, emailOf, NOW + 9000), []);
  // and Grok can then change the hub's own item by its hub- id
  const r = DD.applyUpdates(hub, [{ id: 'hub-i42', status: 'done' }], { now: NOW + 10000, nameOf, by: 'Carlos Test (via Grok)' });
  assert.equal(r.task.subs.find(s => s.id === 'i42').done, true);
});
