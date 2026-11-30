// The DISPO DAILY Slack bot's plumbing (owner 2026-11-30): Slack's request signature, its Web API, and the messages
// (an item list with Done / Reopen buttons). Settings (Vercel): SLACK_BOT_TOKEN, SLACK_SIGNING_SECRET,
// SLACK_DISPO_CHANNEL (the channel the meeting transcripts are posted in). docs/DISPO-DAILY-BOT.md sets the app up.
const crypto = require('crypto');

/** Slack's signature: v0=HMAC-SHA256(signing secret, "v0:<timestamp>:<raw body>"), at most 5 minutes old. */
function verify(secret, raw, ts, sig, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !ts || !sig || Math.abs(nowSec - Number(ts)) > 300) return false;
  const want = Buffer.from('v0=' + crypto.createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')), got = Buffer.from(String(sig));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/** Call a Slack Web API method. GET for lookups (params in the address), POST JSON otherwise. Throws on { ok: false }. */
async function api(method, params = {}, { get = false, fetchImpl = fetch } = {}) {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) throw new Error('The hub has no Slack bot token yet (SLACK_BOT_TOKEN in Vercel).');
  const url = 'https://slack.com/api/' + method + (get ? '?' + new URLSearchParams(params) : '');
  const r = await fetchImpl(url, get ? { headers: { Authorization: 'Bearer ' + token } }
    : { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(params) });
  const j = await r.json().catch(() => ({ ok: false, error: 'http_' + r.status }));
  if (!j.ok) throw Object.assign(new Error('Slack ' + method + ': ' + j.error), { slack: j.error });
  return j;
}

// ---------------------------------------------------------------- messages
const ETF = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dayOf = ms => { const p = Object.fromEntries(ETF.formatToParts(new Date(ms)).map(x => [x.type, x.value])); return { day: `${p.weekday} ${p.month}/${p.day}`, time: `${p.hour}:${p.minute} ${p.dayPeriod}` }; };
const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** "Overdue · Fri 11/27", "Due today · 5:00 PM", "Due Wed 12/2", or "" (Slack mrkdwn). */
function dueText(due, now) {
  if (!due) return '';
  const d = dayOf(due), today = dayOf(now).day;
  return due <= now ? `:red_circle: *Overdue · ${d.day}*` : d.day === today ? `:large_orange_circle: *Due today · ${d.time}*` : `Due ${d.day}`;
}
/** One item: its title and due date, with a Done button (or, once done, struck through with a Reopen button). */
function itemBlock(it, now, done = false, by = '') {
  const due = dueText(it.due, now);
  return { type: 'section', block_id: 'dd:' + it.id,
    text: { type: 'mrkdwn', text: done ? `~${esc(it.title)}~\n:white_check_mark: Done${by ? ' by ' + esc(by) : ''}` : `*${esc(it.title)}*${due ? '\n' + due : ''}` },
    accessory: done ? { type: 'button', action_id: 'dd_reopen', value: it.id, text: { type: 'plain_text', text: 'Reopen' } }
      : { type: 'button', action_id: 'dd_done', value: it.id, style: 'primary', text: { type: 'plain_text', text: 'Done' } } };
}
/** A person's list: a heading line, then each item. */
const listBlocks = (heading, items, now, link = 'https://hub.totalchb.com') => [
  { type: 'section', text: { type: 'mrkdwn', text: heading } },
  ...items.map(it => itemBlock(it, now)),
  { type: 'context', elements: [{ type: 'mrkdwn', text: `Tap *Done* when it's done, or tick it in the <${link}|Universal Team Hub>. Either one updates both.` }] }];
/** The message after a button: the one item's block swapped for its new state, everything else kept. */
const swapItem = (blocks, it, now, done, by) => (blocks || []).map(b => (b.block_id === 'dd:' + it.id ? itemBlock(it, now, done, by) : b));

module.exports = { verify, api, dueText, itemBlock, listBlocks, swapItem, esc };
