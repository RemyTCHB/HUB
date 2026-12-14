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

test('a meeting makes one task per item, owned by its person, tagged DISPO DAILY, the date on the task (not a note), Urgent & Important', () => {
  const r = meeting({}, [], [{ id: 'g-1', title: 'Send comps', assignee: 'sara@totalchb.com', due: '2026-12-02', note: 'Use the new list', urgency: 'urgent-not-important' },
    { id: 'g-2', title: 'Call the title company', assignee: 'nobody@totalchb.com', urgency: 'not-urgent-important' }]);
  assert.deepEqual(r.results.map(x => [x.id, x.created, x.duplicate]), [['g-1', true, ''], ['g-2', true, '']]);
  const [a, b] = r.results.map(x => x.task);
  assert.equal(a.id, DD.taskIdOf('g-1')); assert.equal(a.title, 'Send comps'); assert.equal(a.owner, 'Sara Test');
  assert.equal(a.source, 'DISPO DAILY'); assert.equal(a.urg, 'ui'); assert.equal(a.due, Date.UTC(2026, 11, 2, 22));
  assert.deepEqual(a.subs, []); assert.equal(a.status, 'todo'); assert.equal(a.done, false);
  assert.deepEqual(a.notes.map(n => n.text), ['Use the new list'], 'no date note; a level DISPO DAILY doesn\'t use falls back to the default');
  assert.deepEqual(a.ext, { app: 'dispo-daily', item: 'g-1', date: '2026-11-30' });
  assert.equal(b.owner, ''); assert.equal(b.urg, 'ni'); assert.deepEqual(r.unmatched, ['nobody@totalchb.com']);
});

test('DISPO DAILY: two urgency levels only, and notes that only say when it was added are dropped', () => {
  assert.equal(DD.urgIn('urgent-important'), 'ui'); assert.equal(DD.urgIn('not-urgent-important'), 'ni');
  for (const v of ['urgent-not-important', 'not-urgent-not-important', 'asap', '', undefined]) assert.equal(DD.urgIn(v), '');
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

test('Grok marks items done, reopened, re-dated, reassigned and re-ranked for the person who told it', () => {
  const t = meeting({}, [], [{ id: 'g-1', title: 'Send comps', assignee: 'sara@totalchb.com' }]).results[0].task;
  const by = 'Sara Test (via Grok)';
  const d = DD.applyUpdate(t, { id: 'g-1', status: 'done' }, { now: NOW + 1, nameOf, by });
  assert.equal(d.changed, true); assert.equal(d.task.done, true); assert.equal(d.task.status, 'done'); assert.equal(d.task.doneAt, NOW + 1);
  assert.deepEqual(d.task.log.slice(-1)[0], { at: NOW + 1, by, ev: 'done' }); assert.equal(d.task.updatedBy, by);
  const o = DD.applyUpdate(d.task, { id: 'g-1', status: 'open', assignee: 'monz@totalchb.com', due: '2026-12-04', urgency: 'not-urgent-important' }, { now: NOW + 2, nameOf, by });
  assert.equal(o.task.done, false); assert.equal(o.task.status, 'todo'); assert.equal(o.task.owner, 'Monz Test'); assert.equal(o.task.urg, 'ni');
  assert.equal(DD.applyUpdate(o.task, { id: 'g-1', urgency: 'not-urgent-not-important' }, { now: NOW + 3, nameOf, by }).changed, false, 'other levels are ignored');
  assert.deepEqual(o.task.log.slice(-4).map(e => e.ev), ['owner', 'due', 'urgency', 'reopened']);
  assert.equal(DD.applyUpdate(o.task, { id: 'g-1', status: 'open' }, { now: NOW + 3, nameOf, by }).changed, false);
  // subtasks somebody added in the hub: done reaches them all
  const withSubs = { ...t, subs: [{ id: 's1', title: 'a', status: 'todo', done: false }, { id: 's2', title: 'b', status: 'done', done: true }] };
  const w = DD.applyUpdate(withSubs, { id: 'g-1', status: 'done' }, { now: NOW + 4, nameOf, by });
  assert.equal(w.task.done, true); assert.deepEqual(w.task.subs.map(s => s.status), ['done', 'done']); assert.equal(DD.statusOf(w.task), 'done');
});

test('old meetings: one task per day is split into one task per item, keeping owner, due, status and activity', () => {
  const day = { id: 'dd-2026-11-30', title: 'DISPO DAILY - Mon 11/30/2026', source: 'DISPO DAILY', ext: { app: 'dispo-daily', date: '2026-11-30' }, createdAt: NOW,
    log: [{ at: NOW, ev: 'created' }, { at: NOW + 5, by: 'Sara Test (via Grok)', ev: 'done', sid: 's-a', title: 'Send comps' }],
    subs: [{ id: 's-a', title: 'Send comps', owner: 'Sara Test', status: 'done', done: true, doneAt: NOW + 5, due: NOW + 9, createdAt: NOW, ext: { app: 'dispo-daily', item: 'g-1' } },
      { id: 's-b', title: 'Added by hand', owner: 'Monz Test', status: 'todo', done: false, createdAt: NOW },
      { id: 's-c', title: 'Dropped', owner: 'Monz Test', status: 'cancelled', done: false, createdAt: NOW, ext: { app: 'dispo-daily', item: 'g-3' } }] };
  const parts = DD.splitMeeting(day);
  assert.deepEqual(parts.map(p => p.id), ['g-1', 'hub-s-b'], 'cancelled items are left out');
  const [a, b] = parts.map(p => p.task);
  assert.equal(a.id, DD.taskIdOf('g-1')); assert.equal(a.owner, 'Sara Test'); assert.equal(a.done, true); assert.equal(a.doneAt, NOW + 5); assert.equal(a.due, NOW + 9);
  assert.deepEqual(a.notes, []); assert.equal(a.ext.date, '2026-11-30'); assert.equal(a.urg, 'ui'); assert.deepEqual(a.subs, []);
  assert.deepEqual(a.log.map(e => e.ev), ['created', 'done']); assert.equal(a.log[1].sid, undefined);
  assert.equal(b.ext.item, 'hub-s-b'); assert.equal(DD.itemIdOf(b), 'hub-s-b'); assert.equal(b.status, 'todo');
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
  assert.equal(out[0].change.changedBy, 'Sara Test'); assert.equal(out[0].change.urgency, 'urgent-important');
});
