// The Grok daily bots' API, one handler per board: DISPO DAILY (/api/dispo-daily) and, since 2026-12-15, TC DAILY
// (/api/tc-daily, key TC_DAILY_SECRET, the TC meetings' items in Monz's list). api/dispo-daily.js and api/tc-daily.js
// are one line each. The notes below were written for DISPO DAILY; TC DAILY works the same way.
// /api/dispo-daily: the two-way task sync for the DISPO DAILY Grok bot (owner 2026-11-30). Grok runs the meeting
// follow-up (reads the transcript in Google Drive, assigns the action items, reminds people in Slack); the hub keeps the
// tasks: since 2026-12-14 each action item is its own task in DISPO (the DISPO owner's list), owned by its person, tagged
// "Added by DISPO DAILY" with the meeting date beside the tag (ext.date; never a note): one running list, Team → DISPO →
// DISPO DAILY. No urgency (owner 2026-12-15): an urgency Grok sends is ignored. Rules: api/_lib/dispodaily.js; saving: api/_lib/ddstore.js.
// Grok's guide: docs/DISPO-DAILY-GROK.md; the calls as OpenAPI: docs/dispo-daily-openapi.json.
//
// Access, with DISPO_DAILY_SECRET (Vercel; Grok keeps the same value as its key), any one of:
//   Authorization: Bearer <key>  ·  X-API-Key: <key>  ·  ?key=<key> (only for a tool that can't send headers)
//   · or the signed headers the other connected apps use (X-Hub-Timestamp, X-Hub-Signature).
// POST a JSON body, or GET with the same fields in the address (items as JSON text). Each action also has its own
// address, /api/dispo-daily/<action> (vercel.json rewrites those here).
//   team                          who's who: name, email, role, department (to assign items by email)
//   open                          every open item: id, title, assignee, due, addedOn (what to remind people about)
//   meeting  { date, items }      a task per new item (a repeat of one its person has open is answered "duplicate"), updates the rest
//   update   { items } or id=…    change items: done, reopened, cancelled, renamed, re-dated, reassigned
//   changes  { since }            what changed in the hub since the cursor; the bot's own changes are never sent back
//   report   { date }             the 8 PM report: that day's items (assigned, done, %) and earlier days' open items
// Logs counts only, never the key.
const crypto = require('crypto');
const { rawBody, team, send } = require('./hub');
const { verify } = require('./titleagent');

const MAX = 200;
const BOARDS = {
  DISPO: { name: 'dispo-daily', secret: 'DISPO_DAILY_SECRET', DD: require('./dispodaily'), store: require('./ddstore') },
  TC: { name: 'tc-daily', secret: 'TC_DAILY_SECRET', DD: require('./dispodaily').TC, store: require('./ddstore').TC },
};
const ACTIONS = ['team', 'open', 'meeting', 'update', 'changes', 'report'];
const ACTION_ERR = 'action must be team, open, meeting, update, changes or report.';
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

function allowed(req, query, body, secret) {
  if (req.headers['x-hub-signature']) return verify(secret, body, req.headers['x-hub-timestamp'], req.headers['x-hub-signature']);
  const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() || String(req.headers['x-api-key'] || '').trim() || String(query.get('key') || '').trim();
  return !!given && same(given, secret);
}

// The request's fields: the JSON body (POST) or the address (GET). One item can also be given as id=…&status=… in the address.
function fieldsOf(req, query, body, name) {
  let p = {};
  if (req.method === 'POST' && body.trim()) { p = JSON.parse(body); if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('bad'); }
  for (const k of ['action', 'date', 'since']) if (p[k] === undefined && query.get(k) !== null) p[k] = query.get(k);
  // /api/<name>/<action> (vercel.json rewrites it here): the action from the address
  const m = new RegExp(`^/api/${name}/(team|open|meeting|update|changes|report)/?$`).exec(new URL(req.url || '/', 'https://hub.totalchb.com').pathname);
  if (p.action === undefined && m) p.action = m[1];
  if (p.items === undefined && query.get('items') !== null) p.items = JSON.parse(query.get('items'));
  if (p.items === undefined && query.get('id') !== null) {
    const it = { id: query.get('id') };
    for (const k of ['title', 'assignee', 'due', 'status', 'urgency', 'note', 'by']) if (query.get(k) !== null) it[k] = query.get(k);
    p.items = [it];
  }
  return p;
}

/** The handler for one board: handler('DISPO') is /api/dispo-daily, handler('TC') is /api/tc-daily. */
const handler = which => { const { name, secret: SECRET, DD, store } = BOARDS[which]; return async (req, res) => {
  if (req.method !== 'POST' && req.method !== 'GET') return send(res, 405, { error: 'GET or POST only' });
  const secret = process.env[SECRET];
  if (!secret) return send(res, 503, { error: `The hub is not set up for ${DD.APP} yet (${SECRET}).` });
  const query = new URL(req.url || '/', 'https://hub.totalchb.com').searchParams, body = req.method === 'POST' ? await rawBody(req) : '';
  if (!allowed(req, query, body, secret)) return send(res, 401, { error: 'Missing or wrong key.' });
  let p; try { p = fieldsOf(req, query, body, name); } catch (e) { return send(res, 400, { error: 'The request is not valid JSON (the body, or items in the address).' }); }
  if (!ACTIONS.includes(p.action)) return send(res, 400, { error: ACTION_ERR });
  try {
    const who = await team(), { nameOf } = store.lookups(who);

    if (p.action === 'team') {
      const people = [...new Set([...Object.keys(who.people), ...who.managers])].map(email => ({ email, name: who.nameOf(email),
        role: who.managers.includes(email) ? 'Manager' : (who.admins || []).includes(email) ? 'Admin' : (who.people[email] || {}).role === 'lead' ? 'Team Leader' : 'Member', department: who.managers.includes(email) || (who.admins || []).includes(email) ? '' : (who.people[email] || {}).dept || '' }))
        .filter(x => x.name && x.name !== x.email).sort((a, b) => a.name.localeCompare(b.name));
      console.log(`${name} team: ${people.length} people`);
      return send(res, 200, { ok: true, people });
    }

    if (p.action === 'open') {
      const items = await store.openItems(who), now = Date.now();
      console.log(`${name} open: ${items.length} items`);
      return send(res, 200, { ok: true, now: new Date(now).toISOString(), items });
    }

    if (p.action === 'meeting') {
      if (!DD.isDate(p.date)) return send(res, 400, { error: 'date must be the meeting day as YYYY-MM-DD.' });
      if (!Array.isArray(p.items) || !p.items.length || p.items.length > MAX) return send(res, 400, { error: `items: 1 to ${MAX} action items.` });
      const bad = p.items.map(it => DD.badItem(it, false)).find(Boolean);
      if (bad) return send(res, 400, { error: bad });
      if (new Set(p.items.map(it => it.id)).size !== p.items.length) return send(res, 400, { error: 'Each item id may appear once.' });
      const r = await store.saveMeeting(who, p.date, p.items);
      if (r.error) return send(res, 400, { error: r.error });
      const c = r.counts;
      console.log(`${name} meeting: ${c.created} created, ${c.updated} updated, ${c.unchanged} unchanged, ${c.duplicate} duplicates, ${r.unmatched.length} unmatched`);
      return send(res, 200, { ok: true, ...c, items: r.items, unmatched: r.unmatched });
    }

    if (p.action === 'update') {
      if (!Array.isArray(p.items) || !p.items.length || p.items.length > MAX) return send(res, 400, { error: `items: 1 to ${MAX} changes.` });
      const bad = p.items.map(it => DD.badItem(it, false) || (it.by !== undefined && it.by !== '' && !/^[^@\s]+@[^@\s]+$/.test(String(it.by)) ? `${it.id}: by must be an email` : '')).find(Boolean);
      if (bad) return send(res, 400, { error: bad });
      // Each change is recorded as made by the person who told Grok (by), else by the bot (DISPO DAILY / TC DAILY).
      const r = await store.saveUpdates(who, p.items, it => (it.by ? `${nameOf(it.by) || String(it.by).toLowerCase()} (via Grok)` : DD.APP));
      console.log(`${name} update: ${r.items.length} items, ${r.notFound.length} not found, ${r.unmatched.length} unmatched`);
      return send(res, 200, { ok: true, ...r });
    }

    if (p.action === 'report') {
      const date = p.date === undefined || p.date === null || p.date === '' ? todayET() : p.date;
      if (!DD.isDate(date)) return send(res, 400, { error: 'date must be the meeting day as YYYY-MM-DD.' });
      const r = await store.report(who, date);
      console.log(`${name} report: ${r.today.assigned} assigned, ${r.today.done} done, ${r.earlier.length} earlier`);
      return send(res, 200, { ok: true, ...r });
    }

    if (p.action === 'changes') {
      const since = p.since === undefined || p.since === null || p.since === '' ? Date.now() - 24 * 3600e3 : Number(p.since);
      if (!Number.isFinite(since)) return send(res, 400, { error: 'since must be the cursor from the last answer.' });
      const r = await store.changesSince(who, since);
      console.log(`${name} changes: ${r.found} new, ${r.changes.length} sent`);
      return send(res, 200, { ok: true, cursor: r.cursor, more: r.more, changes: r.changes });
    }

    send(res, 400, { error: ACTION_ERR });
  } catch (e) {
    console.error(name + ' failed', p && p.action, e.code || '', e.message || '');
    send(res, 500, { error: 'The hub could not do that just now. Send it again.' });
  }
}; };

module.exports = { handler, BOARDS };
