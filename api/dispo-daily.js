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
module.exports = require('./_lib/dailyapi').handler('DISPO');
