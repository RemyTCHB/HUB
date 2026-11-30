// The DISPO DAILY bot (owner 2026-11-30), run by the hub with Grok as its brain:
//   1. A Google Apps Script (docs/dispo-daily-transcripts.gs) sends each new DISPO meeting transcript from Google Docs
//      to POST /api/dispo-daily { action: "transcript" }.
//   2. Grok (api/_lib/grok.js) lists the action items, each matched to a team member; the hub saves the meeting
//      (api/_lib/ddstore.js) and posts it in Slack: the list in the DISPO channel, and each person's items to them,
//      with Done buttons (api/slack.js takes the taps).
//   3. Every two hours from 8 AM to 8 PM Eastern (Vercel Cron → api/slack.js), it reminds people in Slack: at 8 AM
//      everyone with open items gets their whole list; later only what is overdue or due before the next round.
// Slack and the hub change the same task, so a tick on either side counts at once. Logs counts only.
const { db } = require('./hub');
const store = require('./ddstore');
const slack = require('./slack');
const grok = require('./grok');
const DD = require('./dispodaily');

const HUB = 'https://hub.totalchb.com';
const SLOTS = [8, 10, 12, 14, 16, 18, 20];   // Eastern hours of the reminder rounds
const ETF = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'long' });
const et = ms => { const p = Object.fromEntries(ETF.formatToParts(new Date(ms)).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), weekday: p.weekday }; };
const longDate = date => { const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); };
const teamList = who => [...new Set([...Object.keys(who.people), ...who.managers])].map(email => ({ email, name: who.nameOf(email), role: who.managers.includes(email) ? 'manager' : (who.people[email] || {}).role, dept: (who.people[email] || {}).dept || '' }))
  .filter(p => p.name && p.name !== p.email);

/** Slack user ids by email, looked up once per run (null when the person isn't in Slack). */
function slackIds() {
  const cache = {};
  return async email => { if (!(email in cache)) { try { cache[email] = (await slack.api('users.lookupByEmail', { email }, { get: true })).user.id; } catch (e) { cache[email] = null; } } return cache[email]; };
}

/** A transcript in: Grok's items saved as that day's meeting, then posted in Slack. Returns counts. */
async function transcript(who, { date, text, title = '', url = '' }) {
  const items = await grok.actionItems({ transcript: text, date, dateLong: longDate(date), team: teamList(who) });
  if (!items.length) {
    await post(`I read *${slack.esc(title || 'the DISPO meeting')}* (${longDate(date)}) and found no action items.${url ? ` <${url}|Open the transcript>` : ''}`);
    return { items: 0 };
  }
  const r = await store.saveMeeting(who, date, items);
  if (r.error) throw new Error(r.error);
  const now = Date.now(), idOf = slackIds(), byPerson = {};
  r.items.forEach(it => (byPerson[it.assignee || ''] = byPerson[it.assignee || ''] || []).push({ ...it, due: it.due ? Date.parse(it.due) : null }));
  // The channel: the whole meeting, person by person; anything unassigned is flagged for the meeting's owner.
  const lines = [];
  for (const [email, list] of Object.entries(byPerson)) {
    const id = email && await idOf(email), who2 = email ? (id ? `<@${id}>` : slack.esc(who.nameOf(email))) : '*Unassigned* (assign these in the hub)';
    lines.push(`${who2}\n` + list.map(it => `• ${slack.esc(it.title)}${it.due ? ' · ' + slack.dueText(it.due, now).replace(/[*]/g, '') : ''}`).join('\n'));
  }
  await post(`*${slack.esc(r.task.title)}*: ${r.items.length} action item${r.items.length === 1 ? '' : 's'} from the meeting.${url ? ` <${url}|Transcript>` : ''} · <${HUB}|Open the hub>\n\n${lines.join('\n\n')}`);
  // Each person: their own items, with Done buttons.
  let dms = 0;
  for (const [email, list] of Object.entries(byPerson)) {
    const id = email && await idOf(email); if (!id) continue;
    await slack.api('chat.postMessage', { channel: id, text: `Your action items from ${r.task.title}`, blocks: slack.listBlocks(`*Your action items from ${slack.esc(r.task.title)}*`, list, now) });
    dms++;
  }
  console.log(`dispo-daily transcript: ${r.items.length} items, ${Object.keys(byPerson).length} people, ${dms} told in Slack, ${r.unmatched.length} unmatched`);
  return { items: r.items.length, people: Object.keys(byPerson).length, dms, task: r.task.id };
}

async function post(text) {
  const channel = process.env.SLACK_DISPO_CHANNEL;
  if (channel) await slack.api('chat.postMessage', { channel, text, unfurl_links: false });
}

/** A reminder round (once per slot a day). At 8 AM: everyone's open items; later: what's overdue or due before the next round. */
async function remind(who, now = Date.now()) {
  const t = et(now), slot = [...SLOTS].reverse().find(h => h <= t.hour);
  if (slot === undefined || t.hour > 20) return { skipped: 'outside 8 AM to 8 PM' };
  const run = db().doc(`ddRemindRuns/${t.date}-${slot}`);
  try { await run.create({ at: now }); } catch (e) { return { skipped: 'already reminded this round' }; }
  const next = slot === 20 ? Infinity : now + (slot + 2 - t.hour) * 3600e3, first = slot === 8;
  const open = await store.openByPerson(who), idOf = slackIds();
  let sent = 0, people = 0;
  for (const [email, items] of Object.entries(open)) {
    const list = first ? items : items.filter(it => it.due && it.due < next);
    if (!list.length) continue;
    people++;
    const id = await idOf(email); if (!id) continue;
    const late = list.filter(it => it.due && it.due <= now).length;
    const heading = first ? `*Good morning. Your open DISPO DAILY items (${list.length}):*` : `*Reminder: ${late ? late + ' overdue' : ''}${late && list.length > late ? ', ' : ''}${list.length > late ? (list.length - late) + ' due soon' : ''}*`;
    await slack.api('chat.postMessage', { channel: id, text: first ? 'Your open DISPO DAILY items' : 'DISPO DAILY reminder', blocks: slack.listBlocks(heading, list, now) });
    sent++;
  }
  await run.set({ sent, people }, { merge: true });
  console.log(`dispo-daily reminders ${t.date} ${slot}:00: ${sent} sent (${people} people due)`);
  return { slot, sent, people };
}

/** A Done or Reopen tap in Slack. Only the item's owner or a manager may change it. Returns { ok, text, item }. */
async function tap(who, { userId, itemId, done }) {
  const user = (await slack.api('users.info', { user: userId }, { get: true })).user, email = String((user.profile || {}).email || '').toLowerCase();
  const { nameOf } = store.lookups(who), name = nameOf(email);
  if (!name) return { ok: false, text: "Your Slack email isn't on the hub's team, so I can't change this item." };
  const link = await store.linkRef(itemId).get();
  if (!link.exists || link.data().removed) return { ok: false, text: 'That item is no longer in the hub.' };
  const owner = (link.data().last || {}).assignee || '';
  if (owner && owner !== email && !who.managers.includes(email)) return { ok: false, text: `Only ${who.nameOf(owner)} or a manager can change this item.` };
  const r = await store.saveUpdates(who, [{ id: itemId, status: done ? 'done' : 'open' }], () => `${name} (via Slack)`);
  if (!r.items.length) return { ok: false, text: 'That item is no longer in the hub.' };
  return { ok: true, name, item: { ...r.items[0], due: r.items[0].due ? Date.parse(r.items[0].due) : null } };
}

module.exports = { transcript, remind, tap, SLOTS, et, longDate, teamList };
