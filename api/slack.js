// /api/slack: the DISPO DAILY Slack bot (api/_lib/ddbot.js).
//   POST: Slack's Interactivity (the Done / Reopen buttons), signed with SLACK_SIGNING_SECRET. Slack wants an answer
//         within 3 seconds, so the hub answers at once and finishes the change in the background, then updates the message.
//   GET:  Vercel Cron (vercel.json, every hour from 12:00 to 01:00 UTC, signed with CRON_SECRET): a reminder round at
//         8, 10, 12, 2, 4, 6 and 8 Eastern, once each, while DISPO_DAILY_REMIND is "true".
// Logs counts only.
const { waitUntil } = require('@vercel/functions');
const { team, send } = require('./_lib/hub');
const slack = require('./_lib/slack');
const bot = require('./_lib/ddbot');

// The raw body exactly as Slack sent it (the signature covers these bytes).
async function readRaw(req) {
  if (typeof req.rawBody === 'string') return req.rawBody;
  const chunks = []; for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

async function cron(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== 'Bearer ' + secret) return send(res, 401, { error: 'Not the scheduler.' });
  if (process.env.DISPO_DAILY_REMIND !== 'true') return send(res, 200, { skipped: 'reminders are off (DISPO_DAILY_REMIND)' });
  try { send(res, 200, await bot.remind(await team())); }
  catch (e) { console.error('dispo-daily reminders failed', e.slack || e.code || '', e.message || ''); send(res, 500, { error: 'The reminders could not be sent.' }); }
}

async function onTap(p) {
  const a = (p.actions || [])[0] || {}, done = a.action_id === 'dd_done';
  const reply = body => fetch(p.response_url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const r = await bot.tap(await team(), { userId: p.user && p.user.id, itemId: a.value, done });
    if (!r.ok) return void await reply({ response_type: 'ephemeral', replace_original: false, text: r.text });
    await reply({ replace_original: true, text: (p.message && p.message.text) || 'DISPO DAILY', blocks: slack.swapItem(p.message && p.message.blocks, r.item, Date.now(), done, r.name) });
    console.log(`dispo-daily slack: an item ${done ? 'done' : 'reopened'}`);
  } catch (e) {
    console.error('dispo-daily slack tap failed', e.slack || e.code || '', e.message || '');
    await reply({ response_type: 'ephemeral', replace_original: false, text: "Sorry, the hub couldn't save that just now. Tap it again in a minute, or tick it in the hub." }).catch(() => {});
  }
}

module.exports = async (req, res) => {
  if (req.method === 'GET') return cron(req, res);
  if (req.method !== 'POST') return send(res, 405, { error: 'GET or POST only' });
  const raw = await readRaw(req);
  if (!slack.verify(process.env.SLACK_SIGNING_SECRET, raw, req.headers['x-slack-request-timestamp'], req.headers['x-slack-signature'])) return send(res, 401, { error: 'Bad signature.' });
  let p = null;
  if (String(req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')) { try { p = JSON.parse(new URLSearchParams(raw).get('payload') || 'null'); } catch (e) { p = null; } }
  else { try { p = JSON.parse(raw); } catch (e) { p = null; } }
  if (!p) return send(res, 400, { error: 'Unreadable request.' });
  if (p.type === 'url_verification') return send(res, 200, { challenge: p.challenge });
  if (p.type === 'block_actions' && (p.actions || []).some(a => a.action_id === 'dd_done' || a.action_id === 'dd_reopen')) {
    waitUntil(onTap(p));
    res.statusCode = 200; return res.end();
  }
  res.statusCode = 200; res.end();
};
