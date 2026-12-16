// DISPO DAILY (owner 2026-11-30): the Grok bot that sits in the daily DISPO meeting sends its action items here.
// Owner 2026-12-14: each action item is its own task (no longer one task per meeting day with subtasks), in the DISPO
// owner's list, owned by the person it belongs to, tagged "Added by DISPO DAILY", with the note "Added from the DISPO
// meeting on Mon 11/30/2026"; they make one running list (Team → DISPO → DISPO DAILY). An item the same person already has
// open under the same title is answered as a duplicate (Grok catches reworded repeats itself).
// Owner 2026-12-15: DISPO DAILY has no urgency. Grok may still send one; it is ignored (new items get none, an existing
// item's stored urgency is left as it is, never shown or sent back). The page shows one running list grouped by property
// address (api/_lib/ddaddress.js), worked out from the titles; nothing about that is stored. Two ways: Grok marks items
// done, reopened, renamed, re-dated, reassigned or removed (api/dispo-daily.js "meeting" / "update"), and Grok asks what's
// open / what changed in the hub, so it stops reminding people who ticked their item in the hub.
// Pure functions (no Firebase) so they can be tested with made-up data. docs/DISPO-DAILY-GROK.md is Grok's side.
// TC DAILY (2026-12-16) is the same for the TC meetings: make(kind) gives each daily its own copy of these rules
// (api/_lib/dailies.js: its name, task ids, notes); this module itself is DISPO DAILY's, as before.
const crypto = require('crypto');
const { KINDS } = require('./dailies');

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
const iso = ms => (ms ? new Date(ms).toISOString() : null);

// ---------------------------------------------------------------- one daily's rules
function make(K) {
  const APP = K.APP, EXT = K.EXT, W = K.word.toLowerCase().replace(/[^a-z0-9]/g, '');
  /** 'DISPO DAILY - Mon 11/30/2026' (TC DAILY: 'TC DAILY - …') */
  function titleFor(date) {
    const [y, m, d] = date.split('-').map(Number), wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()];
    return `${APP} - ${wd} ${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`;
  }

  // ---------------------------------------------------------------- items (one task each)
  const subId = id => K.idPrefix + crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 12);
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
  const stateOf = (t, emailOf) => ({ title: t.title || '', assignee: t.owner ? emailOf(t.owner) : '', due: t.due || null, status: statusOf(t) });
  // What Grok last knew, as compared now: records from before 2026-12-15 also held the urgency, which no longer counts
  // (so dropping it never looks like a change).
  const sameState = (last, now) => { const { urgency, ...was } = last || {}; return J(was) === J(now); };
  const mark = (o, was, is, now) => is === was ? o : { ...o, ...(is !== 'todo' && is !== 'cancelled' && !o.startedAt ? { startedAt: now } : {}),
    doneAt: is === 'done' ? now : null, ...(was === 'cancelled' || is === 'cancelled' ? { cancelledAt: is === 'cancelled' ? now : null } : {}) };
  /** The date note on each task: 'Added from the DISPO meeting on Mon 11/30/2026' (TC DAILY: 'the TC meeting'). */
  const dateNote = date => 'Added from the ' + K.word + ' meeting on ' + titleFor(date).slice(APP.length + 3);
  // Owner 2026-12-14: the meeting date shows beside the "Added by DISPO DAILY" tag (ext.date), never in the notes; notes
  // hold only the real meeting notes. A note that only says when or where it was added (ours from before, or the bot's)
  // is dropped. The page uses the same test (app/app.dc.html ddDateNote).
  // (TC DAILY: the same, with tc for dispo.)
  const DATE_NOTE = new RegExp(`^(added|created|logged|assigned)\\b.{0,40}\\b(${W}|meeting)\\b|^(${W} )?meeting( date)?\\s*[:\\-]|^date added\\s*[:\\-]`, 'i');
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
      const t = mark({ id, company: 'tchb', title: it.title.trim(), owner, status: st, done: st === 'done', order: now,
        ...(due ? { due, dueSet: now } : {}), subs: [], notes, files: [], source: APP, createdAt: now, createdBy: APP,
        ext: { app: EXT, item: it.id, date: ctx.date }, log, updatedBy: by, updatedAt: now }, 'todo', st, now);
      return { task: t, unmatched };
    }
    const before = J(task), log = [...(task.log || [])], add = (ev, x = {}) => log.push({ at: now, by, ev, ...x });
    let t = { ...task, ext: { ...(task.ext || {}), app: EXT, item: it.id } };
    if (it.title !== undefined && it.title.trim() && it.title.trim() !== t.title) { add('renamed', { title: it.title.trim() }); t.title = it.title.trim(); }
    if (it.assignee !== undefined) { const owner = ownerOf(it.assignee); if (owner !== (t.owner || '')) { t.owner = owner; add('owner', { to: owner || 'Unassigned' }); } }
    if (it.due !== undefined) { const due = dueMs(it.due); if (due !== (t.due || null)) { t = { ...t, due, dueSet: due ? now : null }; add('due', { due }); } }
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
      if (l && !l.removed && sameState(l.last, st)) continue;
      out.push({ id, link: { item: id, task: t.id, date, last: st, removed: false },
        change: { id, date, title: st.title, assignee: st.assignee, due: iso(st.due), status: st.status, removed: false,
          new: !l, changedAt: iso(t.updatedAt || now), changedBy: t.updatedBy || '' } });
    }
    for (const [id, l] of Object.entries(links)) {
      if (seen.has(id) || l.removed) continue;
      out.push({ id, link: { ...l, removed: true }, change: { id, date: l.date || '', title: (l.last && l.last.title) || '', assignee: (l.last && l.last.assignee) || '',
        due: iso(l.last && l.last.due), status: 'cancelled', removed: true, new: false, changedAt: iso(now), changedBy: '' } });
    }
    return out;
  }

  /**
   * The bot's 8 PM report for one meeting day (owner 2026-12-15): the items added that day, with how many are done, and
   * every item from earlier days still open (oldest first). Cancelled items don't count as assigned.
   *   tasks: every DISPO DAILY task; date: 'YYYY-MM-DD'; view(t): the item as the bot sees it
   */
  function report(tasks, date, view) {
    const added = t => (t.ext && t.ext.date) || '';
    const todays = tasks.filter(t => added(t) === date).map(view).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const live = todays.filter(x => x.status !== 'cancelled'), done = live.filter(x => x.status === 'done').length;
    const earlier = tasks.filter(t => added(t) && added(t) < date && statusOf(t) === 'open').map(view)
      .sort((a, b) => a.addedOn.localeCompare(b.addedOn) || String(a.id).localeCompare(String(b.id)));
    return { date, today: { assigned: live.length, done, open: live.length - done, cancelled: todays.length - live.length,
      percent: live.length ? Math.round(done / live.length * 100) : 0, items: todays }, earlier };
  }

  return { APP, EXT, KIND: K, report, sameState, titleFor, dueMs, isDate, badItem, applyMeeting, applyUpdate, diffChanges, stateOf, statusOf, itemIdOf, taskIdOf, subId, dateNote, isDateNote, norm };
}

const made = {};
/** The rules for one daily: forKind('dispo') (this module) or forKind('tc'). */
const forKind = k => made[k] || (made[k] = make(KINDS[k]));

module.exports = { ...forKind('dispo'), forKind };
