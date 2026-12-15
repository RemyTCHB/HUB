// node --test tests/   (DISPO DAILY: the Grok bot's meetings, its changes and the hub's changes back; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const DD = require('../api/_lib/dispodaily');

const people = { 'sara@totalchb.com': 'Sara Test', 'carlos@totalchb.com': 'Carlos Test', 'monz@totalchb.com': 'Monz Test' };
const nameOf = e => people[e] || '';
const emailOf = n => Object.keys(people).find(k => people[k] === n) || '';
const NOW = Date.UTC(2026, 10, 30, 15);
const meeting = (found, open, items, x = {}) => DD.applyMeeting(found, open, items, { now: NOW, date: '2026-11-30', nameOf, by: DD.APP, ...x });
const link = t => ({ item: DD.itemIdOf(t), task: t.id, date: '2026-11-30', last: DD.stateOf(t, emailOf), removed: false });

test('the task name, and due dates in Eastern time', () => {
  assert.equal(DD.titleFor('2026-11-30'), 'DISPO DAILY - Mon 11/30/2026');
  assert.equal(DD.dueMs('2026-12-02'), Date.UTC(2026, 11, 2, 22));          // 5:00 PM EST
  assert.equal(DD.dueMs('2026-07-02'), Date.UTC(2026, 6, 2, 21));           // 5:00 PM EDT
  assert.equal(DD.dueMs('2026-12-02T09:30:00-05:00'), Date.UTC(2026, 11, 2, 14, 30));
  assert.equal(DD.dueMs('soon'), null);
  assert.equal(DD.badItem({ id: 'a b', title: 'x' }, true).startsWith('id:'), true);
  assert.equal(DD.badItem({ id: 'g-1', title: 'x', assignee: 'sara' }), 'g-1: assignee must be an email');
  assert.equal(DD.badItem({ id: 'g-1', title: 'x', status: 'finished' }), 'g-1: status must be open, done or cancelled');
  assert.equal(DD.badItem({ id: 'g-1', title: 'Send comps', assignee: 'sara@totalchb.com', due: '2026-12-02', urgency: 'not-urgent-important' }, true), '');
  assert.equal(DD.dateNote('2026-11-30'), 'Added from the DISPO meeting on Mon 11/30/2026');
});

test('a meeting makes one task per item, owned by its person, tagged DISPO DAILY, the date on the task (not a note), no urgency', () => {
  const r = meeting({}, [], [{ id: 'g-1', title: 'Send comps', assignee: 'sara@totalchb.com', due: '2026-12-02', note: 'Use the new list', urgency: 'urgent-not-important' },
    { id: 'g-2', title: 'Call the title company', assignee: 'nobody@totalchb.com', urgency: 'not-urgent-important' }]);
  assert.deepEqual(r.results.map(x => [x.id, x.created, x.duplicate]), [['g-1', true, ''], ['g-2', true, '']]);
  const [a, b] = r.results.map(x => x.task);
  assert.equal(a.id, DD.taskIdOf('g-1')); assert.equal(a.title, 'Send comps'); assert.equal(a.owner, 'Sara Test');
  assert.equal(a.source, 'DISPO DAILY'); assert.equal('urg' in a, false, 'an urgency sent is ignored'); assert.equal(a.due, Date.UTC(2026, 11, 2, 22));
  assert.deepEqual(a.subs, []); assert.equal(a.status, 'todo'); assert.equal(a.done, false);
  assert.deepEqual(a.notes.map(n => n.text), ['Use the new list'], 'no date note');
  assert.deepEqual(a.ext, { app: 'dispo-daily', item: 'g-1', date: '2026-11-30' });
  assert.equal(b.owner, ''); assert.equal('urg' in b, false); assert.deepEqual(r.unmatched, ['nobody@totalchb.com']);
});

test('DISPO DAILY: notes that only say when it was added are dropped', () => {
  for (const txt of ['Added from the DISPO meeting on Mon 11/30/2026', 'Added on 12/14/2026 from the DISPO meeting', 'Meeting date: 12/14/2026', 'Date added - 12/14', 'Created in DISPO meeting 12/14'])
    assert.equal(DD.isDateNote({ text: txt }), true, txt);
  for (const txt of ['Seller wants a 30 day close', 'Added the buyer to the CRM', 'Ask about the meeting with the HOA next week'])
    assert.equal(DD.isDateNote({ text: txt }), false, txt);
  const r = meeting({}, [], [{ id: 'g-9', title: 'Order photos', assignee: 'sara@totalchb.com', note: 'Added on 12/14/2026 from the DISPO meeting' }]);
  assert.deepEqual(r.results[0].task.notes, []);
});

test('duplicates: a new item its person already has open under the same title is answered with the one already there', () => {
  const first = meeting({}, [], [{ id: 'g-1', title: 'Send comps', assignee: 'sara@totalchb.com' }]).results[0].task;
  const r = meeting({}, [first], [{ id: 'g-9', title: '  send COMPS. ', assignee: 'sara@totalchb.com' },
    { id: 'g-10', title: 'Send comps', assignee: 'monz@totalchb.com' },          // someone else: a task of its own
    { id: 'g-11', title: 'Wire funds', assignee: 'sara@totalchb.com' }, { id: 'g-12', title: 'Wire funds', assignee: 'sara@totalchb.com' }]);
  assert.deepEqual(r.results.map(x => x.duplicate), ['g-1', '', '', 'g-11'], 'same meeting repeats are caught too');
  const done = { ...first, status: 'done', done: true };
  assert.equal(meeting({}, [done], [{ id: 'g-9', title: 'Send comps', assignee: 'sara@totalchb.com' }]).results[0].duplicate, '', 'a finished one is not a duplicate');
  // an item Grok already sent is updated, never a duplicate
  const again = meeting({ 'g-1': first }, [first], [{ id: 'g-1', title: 'Send comps', due: '2026-12-03' }]).results[0];
  assert.equal(again.duplicate, ''); assert.equal(again.created, false); assert.equal(again.changed, true);
});

test('Grok marks items done, reopened, re-dated and reassigned for the person who told it; urgency is ignored', () => {
  const t = meeting({}, [], [{ id: 'g-1', title: 'Send comps', assignee: 'sara@totalchb.com' }]).results[0].task;
  const by = 'Sara Test (via Grok)';
  const d = DD.applyUpdate(t, { id: 'g-1', status: 'done' }, { now: NOW + 1, nameOf, by });
  assert.equal(d.changed, true); assert.equal(d.task.done, true); assert.equal(d.task.status, 'done'); assert.equal(d.task.doneAt, NOW + 1);
  assert.deepEqual(d.task.log.slice(-1)[0], { at: NOW + 1, by, ev: 'done' }); assert.equal(d.task.updatedBy, by);
  const o = DD.applyUpdate(d.task, { id: 'g-1', status: 'open', assignee: 'monz@totalchb.com', due: '2026-12-04', urgency: 'not-urgent-important' }, { now: NOW + 2, nameOf, by });
  assert.equal(o.task.done, false); assert.equal(o.task.status, 'todo'); assert.equal(o.task.owner, 'Monz Test'); assert.equal('urg' in o.task, false);
  assert.equal(DD.applyUpdate(o.task, { id: 'g-1', urgency: 'urgent-important' }, { now: NOW + 3, nameOf, by }).changed, false, 'urgency is ignored');
  const kept = DD.applyUpdate({ ...o.task, urg: 'ni' }, { id: 'g-1', urgency: 'urgent-important' }, { now: NOW + 3, nameOf, by });
  assert.equal(kept.changed, false); assert.equal(kept.task.urg, 'ni', 'a stored urgency is left as it is');
  assert.deepEqual(o.task.log.slice(-3).map(e => e.ev), ['owner', 'due', 'reopened']);
  assert.equal(DD.applyUpdate(o.task, { id: 'g-1', status: 'open' }, { now: NOW + 3, nameOf, by }).changed, false);
  // subtasks somebody added in the hub: done reaches them all
  const withSubs = { ...t, subs: [{ id: 's1', title: 'a', status: 'todo', done: false }, { id: 's2', title: 'b', status: 'done', done: true }] };
  const w = DD.applyUpdate(withSubs, { id: 'g-1', status: 'done' }, { now: NOW + 4, nameOf, by });
  assert.equal(w.task.done, true); assert.deepEqual(w.task.subs.map(s => s.status), ['done', 'done']); assert.equal(DD.statusOf(w.task), 'done');
});

test('changes for Grok: ticks and edits in the hub, new and deleted tasks; nothing Grok already knows', () => {
  const r = meeting({}, [], [{ id: 'g-1', title: 'Send comps', assignee: 'sara@totalchb.com' }, { id: 'g-2', title: 'Call', assignee: 'monz@totalchb.com' }]);
  const [a, b] = r.results.map(x => ({ ...x.task, id: 'personal/carlos@totalchb.com/items/' + x.task.id }));
  const links = { 'g-1': link(a), 'g-2': link(b) };
  assert.deepEqual(DD.diffChanges([a, b], links, emailOf, NOW), [], 'nothing new');
  const ticked = { ...a, done: true, status: 'done', updatedBy: 'Sara Test', updatedAt: NOW + 7 };
  const extra = { id: 'personal/carlos@totalchb.com/items/x1', title: 'From the hub', owner: 'Sara Test', source: 'DISPO DAILY', subs: [] };
  const out = DD.diffChanges([ticked, extra], links, emailOf, NOW + 9);
  assert.deepEqual(out.map(o => [o.id, o.change.status, o.change.new, o.change.removed]), [['g-1', 'done', false, false], ['hub-x1', 'open', true, false], ['g-2', 'cancelled', false, true]]);
  assert.equal(out[0].change.changedBy, 'Sara Test'); assert.equal('urgency' in out[0].change, false);
  // what Grok knew from before 2026-12-15 still held the urgency: dropping it is not a change
  const old = { 'g-1': { ...link(a), last: { ...link(a).last, urgency: 'urgent-important' } }, 'g-2': link(b) };
  assert.deepEqual(DD.diffChanges([a, b], old, emailOf, NOW), []);
});

test('the 8 PM report: the day\'s items with done and %, then earlier days\' open items, oldest first', () => {
  const T = (id, date, owner, x = {}) => ({ id: DD.taskIdOf(id), title: id, owner, source: 'DISPO DAILY', subs: [], status: 'todo', done: false, ext: { app: 'dispo-daily', item: id, date }, ...x });
  const view = t => ({ id: DD.itemIdOf(t), status: DD.statusOf(t), addedOn: t.ext.date });
  const tasks = [T('dd-20261214-01', '2026-12-14', 'Carlos Test'), T('dd-20261214-02', '2026-12-14', 'Moe Test'),
    T('dd-20261214-03', '2026-12-14', 'Monz Test', { status: 'done', done: true }),
    T('dd-20261215-01', '2026-12-15', 'Chris Test'), T('dd-20261215-02', '2026-12-15', 'Yanna Test')];
  const d1 = DD.report(tasks.slice(0, 3), '2026-12-14', view);
  assert.deepEqual([d1.today.assigned, d1.today.done, d1.today.open, d1.today.percent, d1.earlier.length], [3, 1, 2, 33, 0]);
  const d2 = DD.report(tasks, '2026-12-15', view);
  assert.deepEqual([d2.today.assigned, d2.today.done, d2.today.percent], [2, 0, 0]);
  assert.deepEqual(d2.earlier.map(x => x.id), ['dd-20261214-01', 'dd-20261214-02'], 'the done one is gone');
  const c = DD.report([...tasks, T('dd-20261215-03', '2026-12-15', 'Moe Test', { status: 'cancelled' }), T('dd-20261215-04', '2026-12-15', 'Moe Test', { status: 'done', done: true })], '2026-12-15', view);
  assert.deepEqual([c.today.assigned, c.today.done, c.today.cancelled, c.today.percent], [3, 1, 1, 33], 'cancelled is left out of assigned');
  assert.equal(DD.report([], '2026-12-15', view).today.percent, 0);
});
