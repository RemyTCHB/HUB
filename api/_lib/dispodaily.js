// DISPO DAILY (owner 2026-11-30): the Grok bot that sits in the daily DISPO meeting sends its action items here.
// Each meeting day is one task in DISPO (the DISPO owner's list), "DISPO DAILY - Mon 11/30/2026", tagged "Added by DISPO DAILY", owned by the
// DISPO Team Leader; each action item is a subtask owned by the person it belongs to. Two ways: Grok marks items done,
// reopened, renamed, re-dated, reassigned or removed (api/dispo-daily.js "meeting" / "update"), and Grok asks every two
// hours what changed in the hub ("changes"), so it stops reminding people who ticked their item in the hub.
// Pure functions (no Firebase) so they can be tested with made-up data. docs/DISPO-DAILY-GROK.md is Grok's side.
const crypto = require('crypto');

const APP = 'DISPO DAILY';
const EXT = 'dispo-daily';
const J = JSON.stringify;

// ---------------------------------------------------------------- dates (Eastern)
const ETF = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const etParts = ts => Object.fromEntries(ETF.formatToParts(new Date(ts)).map(p => [p.type, p.value]));
const etTime = (y, m, d, h) => { const want = Date.UTC(y, m - 1, d, h, 0); let ts = want;
  for (let i = 0; i < 3; i++) { const p = etParts(ts); ts += want - Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute); } return ts; };
/** A due date from Grok: a full ISO time, or 'YYYY-MM-DD' meaning 5:00 PM Eastern that day. null when empty or unreadable. */
function dueMs(v) {
  if (v === null || v === undefined || v === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v).trim());
  if (m) return etTime(+m[1], +m[2], +m[3], 17);
  const t = Date.parse(v); return isNaN(t) ? null : t;
}
const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !isNaN(Date.parse(d + 'T12:00:00Z'));
/** 'DISPO DAILY - Mon 11/30/2026' */
function titleFor(date) {
  const [y, m, d] = date.split('-').map(Number), wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()];
  return `${APP} - ${wd} ${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`;
}
const iso = ms => (ms ? new Date(ms).toISOString() : null);

// ---------------------------------------------------------------- items
const subId = id => 'dd-' + crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 12);
/** Grok's id for a subtask: its own id, or 'hub-<subtask id>' for one somebody added in the hub. */
const itemIdOf = s => (s.ext && s.ext.app === EXT && s.ext.item) || 'hub-' + s.id;
const statusOf = s => (s.status === 'cancelled' ? 'cancelled' : s.done ? 'done' : 'open');
const subStatus = s => s.status || (s.done ? 'done' : 'todo');
/** What Grok tracks for one item. emailOf: owner name -> email ('' when it isn't on the team). */
const stateOf = (s, emailOf) => ({ title: s.title || '', assignee: s.owner ? emailOf(s.owner) : '', due: s.due || null, status: statusOf(s) });
const mark = (o, was, is, now) => is === was ? o : { ...o, ...(is !== 'todo' && is !== 'cancelled' && !o.startedAt ? { startedAt: now } : {}),
  doneAt: is === 'done' ? now : null, ...(was === 'cancelled' || is === 'cancelled' ? { cancelledAt: is === 'cancelled' ? now : null } : {}) };
const liveSubs = subs => subs.filter(s => s.status !== 'cancelled');
const taskStatus = t => { const l = liveSubs(t.subs || []); return !(t.subs || []).length ? (t.done ? 'done' : 'todo') : !l.length ? 'cancelled' : l.every(s => s.done) ? 'done' : l.some(s => s.done || s.status === 'progress') ? 'progress' : 'todo'; };

/** Check one item Grok sent. Returns an error message, or ''. */
function badItem(it, needTitle) {
  if (!it || typeof it !== 'object') return 'each item must be an object';
  if (typeof it.id !== 'string' || !/^[\w.:@-]{1,100}$/.test(it.id)) return 'id: 1 to 100 letters, digits or . _ : @ -';
  if (needTitle && (typeof it.title !== 'string' || !it.title.trim())) return `${it.id}: title is missing`;
  if (it.title !== undefined && (typeof it.title !== 'string' || it.title.length > 300)) return `${it.id}: title must be text up to 300 characters`;
  if (it.assignee !== undefined && it.assignee !== '' && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(String(it.assignee))) return `${it.id}: assignee must be an email`;
  if (it.due !== undefined && it.due !== null && it.due !== '' && dueMs(it.due) === null) return `${it.id}: due must be an ISO time or YYYY-MM-DD`;
  if (it.status !== undefined && !['open', 'done', 'cancelled'].includes(it.status)) return `${it.id}: status must be open, done or cancelled`;
  if (it.note !== undefined && (typeof it.note !== 'string' || it.note.length > 2000)) return `${it.id}: note must be text up to 2000 characters`;
  return '';
}

/**
 * Lay one item from Grok over a subtask (new or existing). Fields Grok leaves out stay as they are.
 *   ctx: { now, nameOf(email) -> team name or '', by: label for the activity ('Sara Albert (via Grok)' or 'DISPO DAILY') }
 * Returns { sub, log: [entries], unmatched: email|'' }.
 */
function laySub(sub, it, ctx) {
  const now = ctx.now, log = [], add = (ev, x = {}) => log.push({ at: now, by: ctx.by, ev, ...x });
  let unmatched = '';
  const ownerOf = email => { if (!email) return ''; const n = ctx.nameOf(String(email).toLowerCase()); if (!n) unmatched = String(email).toLowerCase(); return n; };
  if (!sub) {
    const id = subId(it.id), owner = ownerOf(it.assignee), due = dueMs(it.due), st = it.status === 'done' ? 'done' : it.status === 'cancelled' ? 'cancelled' : 'todo';
    const s = mark({ id, title: it.title.trim(), owner, status: st, done: st === 'done', createdAt: now, by: ctx.by, at: now,
      ...(due ? { due, dueSet: now } : {}), notes: it.note ? [{ id: id + '-note', text: it.note.trim(), by: APP, at: now }] : [], ext: { app: EXT, item: it.id } }, 'todo', st, now);
    add('subtask added', { sid: id, title: s.title, ...(owner ? { to: owner } : {}) });
    if (st !== 'todo') add(st === 'done' ? 'done' : 'cancelled', { sid: id, title: s.title });
    return { sub: s, log, unmatched };
  }
  let s = { ...sub, ext: { ...(sub.ext || {}), app: EXT, item: it.id } };
  if (it.title !== undefined && it.title.trim() && it.title.trim() !== s.title) { add('renamed', { sid: s.id, title: it.title.trim() }); s.title = it.title.trim(); }
  if (it.assignee !== undefined) { const owner = ownerOf(it.assignee); if (owner !== (s.owner || '')) { s.owner = owner; add('owner', { sid: s.id, title: s.title, to: owner || 'Unassigned' }); } }
  if (it.due !== undefined) { const due = dueMs(it.due); if (due !== (s.due || null)) { s = { ...s, due, dueSet: due ? now : null }; add('due', { sid: s.id, title: s.title, due }); } }
  if (it.note !== undefined && it.note.trim() && !(s.notes || []).some(n => n.text === it.note.trim())) s.notes = [...(s.notes || []), { id: s.id + '-note-' + now, text: it.note.trim(), by: APP, at: now }];
  if (it.status !== undefined) {
    const was = subStatus(s), is = it.status === 'done' ? 'done' : it.status === 'cancelled' ? 'cancelled' : (was === 'done' || was === 'cancelled' ? 'todo' : was);
    if (is !== was) {
      s = mark({ ...s, status: is, done: is === 'done', by: ctx.by, at: now }, was, is, now);
      add(is === 'done' ? 'done' : is === 'cancelled' ? 'cancelled' : 'reopened', { sid: s.id, title: s.title });
    }
  }
  if (J(s) !== J(sub)) { s.by = ctx.by; s.at = now; }
  return { sub: s, log, unmatched };
}

/** The task after its subtasks changed: done / reopened like the page, the activity kept to 300 entries. */
function finish(t, before, now, by) {
  const was = before ? taskStatus(before) : 'todo', is = taskStatus(t);
  t.done = is === 'done';
  let out = before ? mark(t, was, is, now) : mark(t, 'todo', is, now);
  if (before && was !== is) out.log = [...out.log, { at: now, by, ev: is === 'done' ? 'done' : is === 'cancelled' ? 'cancelled' : was === 'done' || was === 'cancelled' ? 'reopened' : is === 'progress' ? 'started' : 'not started' }];
  out.log = (out.log || []).slice(-300);
  if (!before || J(out) !== J(before)) { out.updatedBy = by; out.updatedAt = now; }
  return out;
}

/**
 * A meeting from Grok: create that day's task, or add to it / update it.
 *   task: the stored task or null; ctx: { now, date, owner (task owner's name), nameOf, by }
 * Returns { task, created, changed, results: [{ id, sub }], unmatched: [emails] }.
 */
function applyMeeting(task, items, ctx) {
  const now = ctx.now, before = task ? JSON.parse(J(task)) : null, created = !task;
  const t = task ? JSON.parse(J(task)) : { id: 'dd-' + ctx.date, company: 'tchb', title: titleFor(ctx.date), owner: ctx.owner || '', done: false, order: now,
    subs: [], notes: [], files: [], source: APP, createdAt: now, createdBy: APP, ext: { app: EXT, date: ctx.date }, log: [{ at: now, by: APP, ev: 'created', title: titleFor(ctx.date) }] };
  t.subs = t.subs || []; t.log = t.log || [];
  const results = [], unmatched = new Set();
  for (const it of items) {
    const i = t.subs.findIndex(s => itemIdOf(s) === it.id), r = laySub(i < 0 ? null : t.subs[i], it, { ...ctx, by: ctx.by || APP });
    if (i < 0) t.subs.push(r.sub); else t.subs[i] = r.sub;
    t.log.push(...r.log); if (r.unmatched) unmatched.add(r.unmatched);
    results.push({ id: it.id, sub: r.sub });
  }
  const out = finish(t, before, now, ctx.by || APP);
  return { task: out, created, changed: created || J(out) !== J(before), results, unmatched: [...unmatched] };
}

/** Changes to items already in the hub (Grok's "update"): like applyMeeting for one task's items, without creating it. */
function applyUpdates(task, items, ctx) {
  const before = JSON.parse(J(task)), t = JSON.parse(J(task)), results = [], unmatched = new Set();
  for (const it of items) {
    const i = t.subs.findIndex(s => itemIdOf(s) === it.id);
    if (i < 0) { results.push({ id: it.id, sub: null }); continue; }
    const r = laySub(t.subs[i], it, ctx);
    t.subs[i] = r.sub; t.log.push(...r.log); if (r.unmatched) unmatched.add(r.unmatched);
    results.push({ id: it.id, sub: r.sub });
  }
  const out = finish(t, before, ctx.now, ctx.by);
  return { task: out, changed: J(out) !== J(before), results, unmatched: [...unmatched] };
}

/**
 * What changed in the hub since Grok last heard: every DISPO DAILY subtask compared with what Grok last knew (its
 * link record: { item, task, last: state, removed }). New subtasks somebody added in the hub come as new items
 * ('hub-…' ids); subtasks removed in the hub (or a deleted task) come as removed.
 *   tasks: [{ id, title, ext: { date }, subs }]; links: { itemId: link }; emailOf: name -> email; nameOf: who changed it
 * Returns [{ id, link (the new record), change (for Grok) }].
 */
function diffChanges(tasks, links, emailOf, now) {
  const out = [], seen = new Set();
  for (const t of tasks) {
    const date = (t.ext && t.ext.date) || '';
    for (const s of t.subs || []) {
      const id = itemIdOf(s), st = stateOf(s, emailOf), l = links[id];
      seen.add(id);
      if (l && !l.removed && J(l.last) === J(st)) continue;
      out.push({ id, link: { item: id, task: t.id, date, last: st, removed: false },
        change: { id, date, task: t.title, title: st.title, assignee: st.assignee, due: iso(st.due), status: st.status, removed: false,
          new: !l, changedAt: iso(s.at || now), changedBy: s.by || '' } });
    }
  }
  for (const [id, l] of Object.entries(links)) {
    if (seen.has(id) || l.removed) continue;
    out.push({ id, link: { ...l, removed: true }, change: { id, date: l.date || '', task: '', title: (l.last && l.last.title) || '', assignee: (l.last && l.last.assignee) || '',
      due: iso(l.last && l.last.due), status: 'cancelled', removed: true, new: false, changedAt: iso(now), changedBy: '' } });
  }
  return out;
}

module.exports = { APP, EXT, titleFor, dueMs, isDate, badItem, applyMeeting, applyUpdates, diffChanges, stateOf, itemIdOf, subId };
