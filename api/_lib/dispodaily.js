// DISPO DAILY (owner 2026-11-30): the Grok bot that sits in the daily DISPO meeting sends its action items here.
// Owner 2026-12-14: each action item is its own task (no longer one task per meeting day with subtasks), in the DISPO
// owner's list, owned by the person it belongs to, tagged "Added by DISPO DAILY", with the note "Added from the DISPO
// meeting on Mon 11/30/2026"; they make one running list (Team → DISPO → DISPO DAILY). An item the same person already has
// open under the same title is answered as a duplicate (Grok catches reworded repeats itself). Two ways: Grok marks items
// done, reopened, renamed, re-dated, reassigned or removed (api/dispo-daily.js "meeting" / "update"), and Grok asks what's
// open / what changed in the hub, so it stops reminding people who ticked their item in the hub.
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

// ---------------------------------------------------------------- items (one task each)
const subId = id => 'dd-' + crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 12);
const taskIdOf = subId;
/** Grok's id for a task: its own id, or 'hub-<task id>' for one that came from elsewhere. */
const itemIdOf = t => (t.ext && t.ext.app === EXT && t.ext.item) || 'hub-' + String(t.id).split('/').pop();
const liveSubs = subs => (subs || []).filter(s => s.status !== 'cancelled');
// As the page: a task with subtasks follows them; without, it has its own status.
const taskStatus = t => { const subs = t.subs || [];
  if (subs.length) { const l = liveSubs(subs); return !l.length ? 'cancelled' : l.every(s => s.done) ? 'done' : l.some(s => s.done || s.status === 'progress') || t.status === 'progress' ? 'progress' : 'todo'; }
  return t.status === 'cancelled' ? 'cancelled' : t.done ? 'done' : t.status === 'progress' ? 'progress' : 'todo'; };
const statusOf = t => { const s = taskStatus(t); return s === 'cancelled' ? 'cancelled' : s === 'done' ? 'done' : 'open'; };
/** What Grok tracks for one item. emailOf: owner name -> email ('' when it isn't on the team). */
const stateOf = (t, emailOf) => ({ title: t.title || '', assignee: t.owner ? emailOf(t.owner) : '', due: t.due || null, status: statusOf(t), urgency: URG_OUT[t.urg] || null });
const mark = (o, was, is, now) => is === was ? o : { ...o, ...(is !== 'todo' && is !== 'cancelled' && !o.startedAt ? { startedAt: now } : {}),
  doneAt: is === 'done' ? now : null, ...(was === 'cancelled' || is === 'cancelled' ? { cancelledAt: is === 'cancelled' ? now : null } : {}) };
// Urgency (owner 2026-12-14): Grok's words <-> the hub's keys; tasks from apps start Urgent & Important.
const URG_IN = { 'urgent-important': 'ui', 'urgent-not-important': 'un', 'not-urgent-important': 'ni', 'not-urgent-not-important': 'nn' };
const URG_OUT = Object.fromEntries(Object.entries(URG_IN).map(([k, v]) => [v, k]));
// DISPO DAILY uses two levels only (owner 2026-12-14): urgent-important (ASAP, today, tomorrow; on a Friday also next
// week or a Monday deadline) and not-urgent-important (later). Any other value is ignored, as if left out: a new item
// then gets the default (Urgent & Important), an existing one keeps its urgency. Other apps keep all four levels.
const DD_URG = { 'urgent-important': 'ui', 'not-urgent-important': 'ni' };
const urgIn = v => DD_URG[String(v || '').trim().toLowerCase()] || '';
/** The date note on each task: 'Added from the DISPO meeting on Mon 11/30/2026'. */
const dateNote = date => 'Added from the DISPO meeting on ' + titleFor(date).slice(APP.length + 3);
// Owner 2026-12-14: the meeting date shows beside the "Added by DISPO DAILY" tag (ext.date), never in the notes; notes
// hold only the real meeting notes. A note that only says when or where it was added (ours from before, or the bot's)
// is dropped. The page uses the same test (app/app.dc.html ddDateNote).
const DATE_NOTE = /^(added|created|logged|assigned)\b.{0,40}\b(dispo|meeting)\b|^(dispo )?meeting( date)?\s*[:\-]|^date added\s*[:\-]/i;
const isDateNote = n => !!n && (String(n.id || '').endsWith('-date') || (String(n.text || '').length < 140 && DATE_NOTE.test(String(n.text || '').trim())));
const realNote = txt => { const v = String(txt || '').trim(); return v && !isDateNote({ text: v }) ? v : ''; };
/** Same words, ignoring case, spacing and punctuation (for duplicates). */
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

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
 * Lay one item from Grok over its task (new or existing). Fields Grok leaves out stay as they are.
 *   ctx: { now, date (for a new one), nameOf(email) -> team name or '', by: 'Sara Albert (via Grok)' or 'DISPO DAILY' }
 * Returns { task, unmatched: email|'' }.
 */
function layTask(task, it, ctx) {
  const now = ctx.now, by = ctx.by || APP;
  let unmatched = '';
  const ownerOf = email => { if (!email) return ''; const n = ctx.nameOf(String(email).toLowerCase()); if (!n) unmatched = String(email).toLowerCase(); return n; };
  if (!task) {
    const id = taskIdOf(it.id), owner = ownerOf(it.assignee), due = dueMs(it.due), st = it.status === 'done' ? 'done' : it.status === 'cancelled' ? 'cancelled' : 'todo';
    const notes = realNote(it.note) ? [{ id: id + '-note', text: realNote(it.note), by: APP, at: now }] : [];
    const log = [{ at: now, by, ev: 'created', title: it.title.trim() }];
    if (st !== 'todo') log.push({ at: now, by, ev: st });
    const t = mark({ id, company: 'tchb', title: it.title.trim(), owner, status: st, done: st === 'done', order: now, urg: urgIn(it.urgency) || 'ui',
      ...(due ? { due, dueSet: now } : {}), subs: [], notes, files: [], source: APP, createdAt: now, createdBy: APP,
      ext: { app: EXT, item: it.id, date: ctx.date }, log, updatedBy: by, updatedAt: now }, 'todo', st, now);
    return { task: t, unmatched };
  }
  const before = J(task), log = [...(task.log || [])], add = (ev, x = {}) => log.push({ at: now, by, ev, ...x });
  let t = { ...task, ext: { ...(task.ext || {}), app: EXT, item: it.id } };
  if (it.title !== undefined && it.title.trim() && it.title.trim() !== t.title) { add('renamed', { title: it.title.trim() }); t.title = it.title.trim(); }
  if (it.assignee !== undefined) { const owner = ownerOf(it.assignee); if (owner !== (t.owner || '')) { t.owner = owner; add('owner', { to: owner || 'Unassigned' }); } }
  if (it.due !== undefined) { const due = dueMs(it.due); if (due !== (t.due || null)) { t = { ...t, due, dueSet: due ? now : null }; add('due', { due }); } }
  if (urgIn(it.urgency) && urgIn(it.urgency) !== t.urg) { t.urg = urgIn(it.urgency); add('urgency', { to: t.urg }); }
  if (realNote(it.note) && !(t.notes || []).some(n => n.text === realNote(it.note))) t.notes = [...(t.notes || []), { id: t.id + '-note-' + now, text: realNote(it.note), by: APP, at: now }];
  if (it.status !== undefined) {
    const was = taskStatus(t);
    if ((t.subs || []).length) {   // subtasks somebody added in the hub: done / cancelled reaches them all
      if (it.status !== 'open' || was === 'done' || was === 'cancelled') {
        const to = it.status === 'done' ? 'done' : it.status === 'cancelled' ? 'cancelled' : 'todo';
        t.subs = t.subs.map(s => { const sw = s.status || (s.done ? 'done' : 'todo'); if (it.status === 'done' && sw === 'cancelled') return s;
          return sw === to ? s : mark({ ...s, status: to, done: to === 'done', by, at: now }, sw, to, now); });
      }
    } else {
      const is = it.status === 'done' ? 'done' : it.status === 'cancelled' ? 'cancelled' : (was === 'done' || was === 'cancelled' ? 'todo' : was);
      if (is !== was) t = { ...t, status: is, done: is === 'done' };
    }
    const is = taskStatus(t);
    if (is !== was) { t.done = is === 'done'; t = mark(t, was, is, now); add(is === 'done' ? 'done' : is === 'cancelled' ? 'cancelled' : 'reopened'); }
  }
  t.log = log.slice(-300);
  if (J(t) !== before) { t.updatedBy = by; t.updatedAt = now; }
  return { task: t, unmatched };
}

/**
 * A meeting from Grok: each item creates its task or updates it.
 *   found: { itemId: task } for the items already in the hub; open: every open DISPO DAILY task (for duplicates)
 *   ctx: { now, date, nameOf, by }
 * Returns { results: [{ id, task, created, changed, duplicate }] , unmatched: [emails] }.
 * A new item that its person already has open under the same title is a duplicate: nothing is made, and the answer
 * gives the id of the one already there (Grok should use that id from then on).
 */
function applyMeeting(found, open, items, ctx) {
  const results = [], unmatched = new Set(), pool = [...open];
  for (const it of items) {
    const was = found[it.id] || null;
    if (!was) {
      const owner = it.assignee ? ctx.nameOf(String(it.assignee).toLowerCase()) : '';
      const dup = pool.find(t => statusOf(t) === 'open' && (t.owner || '') === owner && norm(t.title) === norm(it.title));
      if (dup) { results.push({ id: it.id, task: dup, created: false, changed: false, duplicate: itemIdOf(dup) }); continue; }
    }
    const r = layTask(was, it, ctx);
    if (r.unmatched) unmatched.add(r.unmatched);
    if (!was) pool.push(r.task);
    results.push({ id: it.id, task: r.task, created: !was, changed: !was || J(r.task) !== J(was), duplicate: '' });
  }
  return { results, unmatched: [...unmatched] };
}

/** Changes to one item already in the hub (Grok's "update"). Returns { task, changed, unmatched }. */
function applyUpdate(task, it, ctx) {
  const r = layTask(task, it, ctx);
  return { task: r.task, changed: J(r.task) !== J(task), unmatched: r.unmatched };
}

/**
 * Split a meeting task from before 2026-12-14 (one task per day, one subtask per item) into one task per item.
 * Each keeps its title, owner, due date, status, notes and its own activity; cancelled items are left out (Grok
 * already knows). Returns [{ id: Grok's item id, task }].
 */
function splitMeeting(day) {
  const date = (day.ext && day.ext.date) || String(day.id || '').replace(/^dd-/, ''), at = day.createdAt || Date.now();
  return (day.subs || []).filter(s => s.status !== 'cancelled').map(s => {
    const item = (s.ext && s.ext.app === EXT && s.ext.item) || 'hub-' + s.id, id = taskIdOf(item), st = s.status || (s.done ? 'done' : 'todo');
    const log = [{ at: s.createdAt || at, by: s.by && !s.by.includes('(via') ? s.by : APP, ev: 'created', title: s.title },
      ...(day.log || []).filter(e => e.sid === s.id && e.ev !== 'subtask added').map(({ sid, ...e }) => e)];
    const task = { id, company: day.company || 'tchb', title: s.title || '', owner: s.owner || '', status: st, done: st === 'done', order: s.createdAt || at,
      urg: 'ui', ...(s.due ? { due: s.due, dueSet: s.dueSet || at } : {}), subs: [], files: [],
      notes: (s.notes || []).filter(n => !isDateNote(n)),
      source: APP, createdAt: s.createdAt || at, createdBy: APP, ext: { app: EXT, item, date },
      ...(s.startedAt ? { startedAt: s.startedAt } : {}), ...(s.doneAt ? { doneAt: s.doneAt } : {}),
      log: log.slice(-300), updatedBy: s.by || APP, updatedAt: s.at || at };
    return { id: item, task };
  });
}

/**
 * What changed in the hub since Grok last heard: every DISPO DAILY task compared with what Grok last knew (its link
 * record: { item, task, last: state, removed }). Tasks somebody added to DISPO DAILY another way come as new items
 * ('hub-…' ids); tasks deleted in the hub come as removed.
 *   tasks: [{ id (its path), title, ext: { date }, ... }]; links: { itemId: link }; emailOf: name -> email
 * Returns [{ id, link (the new record), change (for Grok) }].
 */
function diffChanges(tasks, links, emailOf, now) {
  const out = [], seen = new Set();
  for (const t of tasks) {
    const id = itemIdOf(t), st = stateOf(t, emailOf), l = links[id], date = (t.ext && t.ext.date) || '';
    seen.add(id);
    if (l && !l.removed && J(l.last) === J(st)) continue;
    out.push({ id, link: { item: id, task: t.id, date, last: st, removed: false },
      change: { id, date, title: st.title, assignee: st.assignee, due: iso(st.due), status: st.status, urgency: st.urgency, removed: false,
        new: !l, changedAt: iso(t.updatedAt || now), changedBy: t.updatedBy || '' } });
  }
  for (const [id, l] of Object.entries(links)) {
    if (seen.has(id) || l.removed) continue;
    out.push({ id, link: { ...l, removed: true }, change: { id, date: l.date || '', title: (l.last && l.last.title) || '', assignee: (l.last && l.last.assignee) || '',
      due: iso(l.last && l.last.due), status: 'cancelled', urgency: (l.last && l.last.urgency) || null, removed: true, new: false, changedAt: iso(now), changedBy: '' } });
  }
  return out;
}

module.exports = { APP, EXT, URG_IN, DD_URG, urgIn, titleFor, dueMs, isDate, badItem, applyMeeting, applyUpdate, splitMeeting, diffChanges, stateOf, statusOf, itemIdOf, taskIdOf, subId, dateNote, isDateNote, norm };
