// DISPO DAILY's brain: Grok (xAI API) reads the daily DISPO meeting's transcript and lists its action items, each
// matched to a team member's email (owner 2026-11-30). Key: XAI_API_KEY (Vercel); model: XAI_MODEL (default grok-4).
// Only the transcript, the meeting date and the team's names / emails / departments go to xAI.
const crypto = require('crypto');
const { dueMs } = require('./dispodaily');

const URL = 'https://api.x.ai/v1/chat/completions';
const MAX_TRANSCRIPT = 150000;   // characters
const MAX_ITEMS = 100;

const INSTRUCTIONS = `You read the transcript of Total Cash Home Buyers' daily DISPO meeting (dispositions: selling and
closing the houses the company has bought) and list its action items.

Rules:
- An action item is a concrete task someone agreed to do or was asked to do. Leave out updates, opinions and small talk.
- One item per task. Write the title as a short instruction that starts with a verb (at most 120 characters), and include
  the property address or buyer when the meeting named one, e.g. "Send comps to the buyer for 12 Oak St".
- assignee_email: the email of the team member who owns it, chosen from the team list (people are usually called by
  their first name). Leave it "" when nobody was named or you are not sure who was meant. Never invent an email.
- due: when a deadline was said, resolve it against the meeting date (Eastern time): a day as YYYY-MM-DD, or a day and
  time as an ISO time with its offset (-05:00 in winter, -04:00 in summer). "Tomorrow", "Friday", "end of day" count.
  Leave it "" when no deadline was said.
- note: one short line of useful context from the meeting (at most 200 characters), or "".
- Never make up tasks, people or dates that the transcript doesn't support.`;

const SCHEMA = { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: {
  type: 'object', additionalProperties: false, required: ['title', 'assignee_email', 'due', 'note'],
  properties: { title: { type: 'string' }, assignee_email: { type: 'string' }, due: { type: 'string' }, note: { type: 'string' } } } } } };

/** The message Grok gets: the meeting date, the team, the transcript. team: [{ name, email, role, dept }]. */
function prompt(transcript, dateLong, team) {
  const people = team.map(p => `- ${p.name} <${p.email}>, ${p.role === 'manager' ? 'Manager' : (p.role === 'lead' ? 'Team Leader' : 'Member') + (p.dept ? ', ' + p.dept : '')}`).join('\n');
  return `Meeting date: ${dateLong} (Eastern time)\n\nTeam:\n${people}\n\nTranscript:\n${String(transcript).slice(0, MAX_TRANSCRIPT)}`;
}

/** Grok's answer as DISPO DAILY items: emails checked against the team, dates checked, a stable id per item. */
function toItems(answer, date, team) {
  const emails = new Set(team.map(p => p.email)), seen = new Set(), out = [];
  for (const it of (answer && Array.isArray(answer.items) ? answer.items : []).slice(0, MAX_ITEMS)) {
    const title = String(it.title || '').trim().slice(0, 300);
    if (!title) continue;
    const email = String(it.assignee_email || '').trim().toLowerCase(), assignee = emails.has(email) ? email : '';
    const due = it.due && dueMs(it.due) !== null ? String(it.due).trim() : '';
    const id = `slack-${date}-${crypto.createHash('sha1').update(title.toLowerCase() + '|' + assignee).digest('hex').slice(0, 10)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, title, assignee, ...(due ? { due } : {}), ...(String(it.note || '').trim() ? { note: String(it.note).trim().slice(0, 500) } : {}) });
  }
  return out;
}

/** Ask Grok for the meeting's action items. Throws with a plain message when xAI can't be reached or refuses. */
async function actionItems({ transcript, date, dateLong, team, fetchImpl = fetch }) {
  const key = process.env.XAI_API_KEY;
  if (!key) throw new Error('The hub has no xAI key yet (XAI_API_KEY in Vercel).');
  const r = await fetchImpl(URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ model: process.env.XAI_MODEL || 'grok-4', temperature: 0,
      messages: [{ role: 'system', content: INSTRUCTIONS }, { role: 'user', content: prompt(transcript, dateLong, team) }],
      response_format: { type: 'json_schema', json_schema: { name: 'action_items', strict: true, schema: SCHEMA } } }) });
  if (!r.ok) throw new Error(`Grok answered ${r.status}${r.status === 401 ? ' (check XAI_API_KEY)' : r.status === 404 ? ' (check XAI_MODEL)' : ''}.`);
  const j = await r.json();
  let answer; try { answer = JSON.parse(j.choices[0].message.content); } catch (e) { throw new Error('Grok sent an answer the hub could not read.'); }
  return toItems(answer, date, team);
}

module.exports = { actionItems, toItems, prompt, INSTRUCTIONS, SCHEMA };
