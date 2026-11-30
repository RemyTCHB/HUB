// POST /api/dispo-daily: DISPO DAILY's API for an outside bot (rules: api/_lib/dispodaily.js; saving: api/_lib/ddstore.js;
// the guide: docs/DISPO-DAILY-API.md). The hub's own Slack bot (api/slack.js) uses the same saving code without this.
// Signed like the other connected apps (X-Hub-Timestamp, X-Hub-Signature) with DISPO_DAILY_SECRET.
//   { action: "meeting", date, items }  creates or adds to that day's task, "DISPO DAILY - Mon 11/30/2026" (MGMT)
//   { action: "update", items }         changes items already in the hub (done, reopened, removed, renamed, re-dated…)
//   { action: "changes", since }        what changed in the hub since the cursor; the caller's own changes are never sent
//   { action: "transcript", doc, date, title, url, text }  a DISPO meeting transcript from Google Docs (the Apps Script in
//        docs/dispo-daily-transcripts.gs): answered at once (202); Grok then lists its action items, the hub saves the
//        meeting and posts it in Slack (api/_lib/ddbot.js). Each doc is read once, unless again: true.
// Logs counts only.
const { waitUntil } = require('@vercel/functions');
const { db, rawBody, team, send } = require('./_lib/hub');
const { verify } = require('./_lib/titleagent');
const DD = require('./_lib/dispodaily');
const store = require('./_lib/ddstore');
const bot = require('./_lib/ddbot');
const slack = require('./_lib/slack');

const MAX = 200;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const body = await rawBody(req), secret = process.env.DISPO_DAILY_SECRET;
  if (!secret) return send(res, 503, { error: 'The hub is not set up for DISPO DAILY yet (DISPO_DAILY_SECRET).' });
  if (!verify(secret, body, req.headers['x-hub-timestamp'], req.headers['x-hub-signature'])) return send(res, 401, { error: 'Bad signature.' });
  let p; try { p = JSON.parse(body) || {}; } catch (e) { return send(res, 400, { error: 'Not JSON.' }); }
  try {
    const who = await team(), { nameOf } = store.lookups(who);

    if (p.action === 'meeting') {
      if (!DD.isDate(p.date)) return send(res, 400, { error: 'date must be the meeting day as YYYY-MM-DD.' });
      if (!Array.isArray(p.items) || !p.items.length || p.items.length > MAX) return send(res, 400, { error: `items: 1 to ${MAX} action items.` });
      const bad = p.items.map(it => DD.badItem(it, false)).find(Boolean);
      if (bad) return send(res, 400, { error: bad });
      if (new Set(p.items.map(it => it.id)).size !== p.items.length) return send(res, 400, { error: 'Each item id may appear once.' });
      const r = await store.saveMeeting(who, p.date, p.items);
      if (r.error) return send(res, 400, { error: r.error });
      console.log(`dispo-daily meeting: ${r.items.length} items, ${r.created ? 'created' : r.changed ? 'updated' : 'no change'}, ${r.unmatched.length} unmatched`);
      return send(res, 200, { ok: true, task: r.task.id, title: r.task.title, created: r.created, items: r.items, unmatched: r.unmatched });
    }

    if (p.action === 'update') {
      if (!Array.isArray(p.items) || !p.items.length || p.items.length > MAX) return send(res, 400, { error: `items: 1 to ${MAX} changes.` });
      const bad = p.items.map(it => DD.badItem(it, false) || (it.by !== undefined && !/^[^@\s]+@[^@\s]+$/.test(String(it.by)) ? `${it.id}: by must be an email` : '')).find(Boolean);
      if (bad) return send(res, 400, { error: bad });
      // Each change is recorded as made by the person who told the bot (by), else by DISPO DAILY.
      const r = await store.saveUpdates(who, p.items, it => (it.by ? `${nameOf(it.by) || String(it.by).toLowerCase()} (via Grok)` : DD.APP));
      console.log(`dispo-daily update: ${r.items.length} items, ${r.notFound.length} not found, ${r.unmatched.length} unmatched`);
      return send(res, 200, { ok: true, ...r });
    }

    if (p.action === 'changes') {
      const since = p.since === undefined || p.since === null || p.since === '' ? Date.now() - 24 * 3600e3 : Number(p.since);
      if (!Number.isFinite(since)) return send(res, 400, { error: 'since must be the cursor from the last answer.' });
      const r = await store.changesSince(who, since);
      console.log(`dispo-daily changes: ${r.found} new, ${r.changes.length} sent`);
      return send(res, 200, { ok: true, cursor: r.cursor, more: r.more, changes: r.changes });
    }

    if (p.action === 'transcript') {
      if (!DD.isDate(p.date)) return send(res, 400, { error: 'date must be the meeting day as YYYY-MM-DD.' });
      if (typeof p.doc !== 'string' || !/^[\w-]{10,200}$/.test(p.doc)) return send(res, 400, { error: 'doc must be the Google Doc id.' });
      if (typeof p.text !== 'string' || p.text.trim().length < 200) return send(res, 400, { error: 'text: the transcript (at least 200 characters).' });
      if (p.text.length > 400000) return send(res, 400, { error: 'text is too long (400,000 characters at most).' });
      const seen = db().doc('ddTranscripts/' + p.doc);
      if (!p.again) { try { await seen.create({ date: p.date, at: Date.now() }); } catch (e) { return send(res, 200, { ok: true, skipped: 'already read' }); } }
      else await seen.set({ date: p.date, at: Date.now() });
      const title = String(p.title || '').slice(0, 200), url = /^https:\/\/docs\.google\.com\//.test(String(p.url || '')) ? String(p.url) : '';
      waitUntil(bot.transcript(who, { date: p.date, text: p.text, title, url }).then(r => seen.set({ ...r, done: Date.now() }, { merge: true })).catch(async e => {
        console.error('dispo-daily transcript failed', e.slack || e.code || '', e.message || '');
        await seen.delete().catch(() => {});   // the script sends it again next time
        if (process.env.SLACK_DISPO_CHANNEL && process.env.SLACK_BOT_TOKEN) await slack.api('chat.postMessage', { channel: process.env.SLACK_DISPO_CHANNEL,
          text: `I couldn't turn the DISPO meeting of ${bot.longDate(p.date)} into tasks: ${e.message || 'unknown error'} I'll try again with the next check.` }).catch(() => {});
      }));
      return send(res, 202, { ok: true, accepted: true });
    }

    send(res, 400, { error: 'action must be meeting, update, changes or transcript.' });
  } catch (e) {
    console.error('dispo-daily failed', p && p.action, e.code || '', e.message || '');
    send(res, 500, { error: 'The hub could not do that just now. Send it again.' });
  }
};
