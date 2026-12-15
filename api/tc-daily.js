// /api/tc-daily: the two-way task sync for the TC DAILY Grok bot (owner 2026-12-15), a copy of DISPO DAILY for the TC
// meetings (the TC check-in on Mondays and Tuesday to Friday). The same six calls as /api/dispo-daily
// (team, open, meeting, update, changes, report; /api/tc-daily/<action>, vercel.json rewrites those here), its own key
// TC_DAILY_SECRET (Vercel; Grok keeps the same value), and its own items: one task each in the TC owner's list
// (HUB_TC_DAILY_OWNER, default monz@totalchb.com), tagged "Added by TC DAILY", shown in Team → TC → TC DAILY.
// Grok's guide: docs/TC-DAILY-GROK.md; the calls as OpenAPI: docs/tc-daily-openapi.json. Code: api/_lib/dailyapi.js.
module.exports = require('./_lib/dailyapi').handler('TC');
