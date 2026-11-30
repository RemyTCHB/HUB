// node --test tests/   (the DISPO DAILY bot: Slack's signature and messages, Grok's answer; made-up people, no network)
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const slack = require('../api/_lib/slack');
const grok = require('../api/_lib/grok');

const team = [{ name: 'Sara Test', email: 'sara@totalchb.com', role: 'member', dept: 'DISPO' }, { name: 'Monz Test', email: 'monz@totalchb.com', role: 'lead', dept: 'TC' },
  { name: 'Brandy Test', email: 'brandy@totalchb.com', role: 'manager', dept: '' }];

test("Slack's signature: right secret and fresh only", () => {
  const raw = 'payload=%7B%7D', ts = 1795900000, sig = 'v0=' + crypto.createHmac('sha256', 's3').update(`v0:${ts}:${raw}`).digest('hex');
  assert.equal(slack.verify('s3', raw, String(ts), sig, ts + 10), true);
  assert.equal(slack.verify('other', raw, String(ts), sig, ts + 10), false);
  assert.equal(slack.verify('s3', raw + 'x', String(ts), sig, ts + 10), false);
  assert.equal(slack.verify('s3', raw, String(ts), sig, ts + 400), false, 'older than 5 minutes');
  assert.equal(slack.verify('', raw, String(ts), sig, ts), false);
});

test('Grok\'s answer becomes items: team emails only, readable dates, stable ids, no repeats', () => {
  const items = grok.toItems({ items: [
    { title: 'Send comps to the buyer for 12 Oak St', assignee_email: 'Sara@totalchb.com', due: '2026-12-02', note: 'Asked twice' },
    { title: 'Order the title search', assignee_email: 'someone@gmail.com', due: 'next week-ish', note: '' },
    { title: 'Send comps to the buyer for 12 Oak St', assignee_email: 'sara@totalchb.com', due: '', note: '' },
    { title: '   ', assignee_email: '', due: '', note: '' }] }, '2026-11-30', team);
  assert.equal(items.length, 2);
  assert.deepEqual(items.map(i => [i.title, i.assignee, i.due || '', i.note || '']), [
    ['Send comps to the buyer for 12 Oak St', 'sara@totalchb.com', '2026-12-02', 'Asked twice'], ['Order the title search', '', '', '']]);
  assert.match(items[0].id, /^slack-2026-11-30-[0-9a-f]{10}$/);
  assert.equal(grok.toItems({ items: [{ title: 'Send comps to the buyer for 12 Oak St', assignee_email: 'sara@totalchb.com', due: '', note: '' }] }, '2026-11-30', team)[0].id, items[0].id, 'the same item gets the same id');
  assert.match(grok.prompt('hello', 'Monday, November 30, 2026', team), /Sara Test <sara@totalchb.com>, Member, DISPO\n- Monz Test <monz@totalchb.com>, Team Leader, TC\n- Brandy Test <brandy@totalchb.com>, Manager/);
});

test('Grok is asked with the instructions and a strict answer shape; failures say what to check', async () => {
  process.env.XAI_API_KEY = 'test-only';
  let sent;
  const ok = async (url, o) => { sent = { url, ...JSON.parse(o.body), auth: o.headers.Authorization };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ items: [{ title: 'Call the seller', assignee_email: 'monz@totalchb.com', due: '2026-12-01T10:00:00-05:00', note: '' }] }) } }] }) }; };
  const items = await grok.actionItems({ transcript: 'x'.repeat(300), date: '2026-11-30', dateLong: 'Monday, November 30, 2026', team, fetchImpl: ok });
  assert.equal(sent.url, 'https://api.x.ai/v1/chat/completions'); assert.equal(sent.auth, 'Bearer test-only');
  assert.equal(sent.response_format.json_schema.strict, true); assert.equal(sent.messages[0].content, grok.INSTRUCTIONS);
  assert.deepEqual(items.map(i => [i.title, i.assignee, i.due]), [['Call the seller', 'monz@totalchb.com', '2026-12-01T10:00:00-05:00']]);
  await assert.rejects(grok.actionItems({ transcript: 'x', date: '2026-11-30', dateLong: '', team, fetchImpl: async () => ({ ok: false, status: 401 }) }), /check XAI_API_KEY/);
  delete process.env.XAI_API_KEY;
  await assert.rejects(grok.actionItems({ transcript: 'x', date: '2026-11-30', dateLong: '', team, fetchImpl: ok }), /XAI_API_KEY/);
});

test('Slack messages: an item with Done, then struck through with Reopen; only that item changes', () => {
  const now = Date.UTC(2026, 10, 30, 15), a = { id: 'g-1', title: 'Send comps <now>', due: now - 3600e3 }, b = { id: 'g-2', title: 'Order the title', due: null };
  const blocks = slack.listBlocks('*Your items*', [a, b], now);
  assert.equal(blocks[1].accessory.action_id, 'dd_done'); assert.equal(blocks[1].accessory.value, 'g-1');
  assert.match(blocks[1].text.text, /\*Send comps &lt;now&gt;\*\n:red_circle: \*Overdue · Mon 11\/30\*/);
  const after = slack.swapItem(blocks, a, now, true, 'Sara Test');
  assert.equal(after[1].accessory.action_id, 'dd_reopen'); assert.match(after[1].text.text, /^~Send comps &lt;now&gt;~\n:white_check_mark: Done by Sara Test$/);
  assert.deepEqual(after[2], blocks[2]); assert.deepEqual(after[0], blocks[0]);
  assert.equal(slack.dueText(Date.UTC(2026, 10, 30, 22), now), ':large_orange_circle: *Due today · 5:00 PM*');
  assert.equal(slack.dueText(Date.UTC(2026, 11, 2, 22), now), 'Due Wed 12/2');
});
