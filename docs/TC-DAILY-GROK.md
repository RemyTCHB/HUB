# TC DAILY Bot: Build Guide for Grok

Give this whole page to the Grok bot maker. It describes the bot to build, the connections it needs, and the six
calls it makes to the Universal Team Hub. **Grok runs the bot; the hub keeps the tasks** and keeps them in step both ways.

TC DAILY is the TC team's twin of the DISPO DAILY bot: the same calls and the same answers (version 1.1.0), at its own
address (`/api/tc-daily/`), with **its own key**. It is a separate bot: the DISPO DAILY key does not open TC DAILY,
the TC DAILY key does not open DISPO DAILY, and their items never mix. TC DAILY's items live in Monz's list (the TC
Team Leader).

## 1. What the Bot Does

The TC team meets every weekday. The bot **joins each meeting live as Grok**, and right after the meeting ends it turns
the meeting into action items, puts them in the hub, and reminds each person in Slack until their items are done.
**Slack goes through the bot's own Slack app**: one summary per meeting in the private Slack channel
**#tc-daily-meetings**; everything else by direct message, one to one, and people message the bot back there.

**The meetings** (Eastern time):

| Day | Time | Google Meet |
| --- | --- | --- |
| Monday | 11:00 to 11:30 AM | The Monday link |
| Tuesday to Friday | 10:30 to 11:00 AM | The Tuesday to Friday link |

The two meeting links are in the bot's private settings (given with this guide, not written here: this page is public).

1. **Join the meeting live, then process it as soon as it ends**: join as Grok at the start time and listen to the
   whole meeting. Right after it ends, list its action items, give each one to the person it belongs to, **check them against what's already open** (`open`), and save only what's new or changed.
   In the hub **each action item is its own task**, owned by its person, tagged *Added by TC DAILY* with the meeting
   date beside the tag (Mon 11/30/2026). They make **one running list** (Team → TC → **TC DAILY**)
   that grows meeting after meeting; there is no task per day. Open items from earlier days stay on it with
   their original date, and the page groups everything **by property address**, taken from the start of each title
   (see section 4). TC DAILY has **no urgency**.
   **Backup only**: if the bot couldn't join a meeting live (or dropped out of it), it reads that meeting's transcript
   in the TC transcripts folder in Google Drive once it appears, and processes it the same way. The transcripts are
   never the main way.
2. **Tell the team in Slack**: post the meeting's summary in #tc-daily-meetings (the whole list, person by
   person), and send each person their own items by direct message.
3. **AFrame TC notes, only when asked in the meeting**: when someone in the meeting explicitly asks (for example
   "Grok, add to TC notes for 123 Main St: the lender needs the payoff by Friday"), add that one note to that
   property's **TC notes** in AFrame. Never on its own initiative, and never a summary of the meeting. See section 5.
4. **Remind, every 2 hours from 8 AM to 8 PM Eastern, every day** (8, 10, 12, 2, 4, 6, 8): ask the hub what's open and
   remind each person by direct message.
   - **8 AM**: everyone with open items gets their full list.
   - **The other rounds**: only people with something **overdue**, or **due before the next round**.
5. **When someone messages the bot that they did something** ("I ordered the payoff"): mark it done in the hub and reply to
   confirm. The same for "I didn't finish it after all" (reopen), a new due date, or handing it to someone else.
6. **The 8 PM report**: the day's items (assigned, done, the completion percentage), then the open items from earlier
   days. The `report` call gives all of it in one answer.
7. **Ticks in the hub count too**: people can also tick their items in the hub. The bot doesn't need to track that,
   because each reminder round asks the hub what's still open, so nobody is reminded about something they finished.

## 2. Connections

| Connection | What for |
| --- | --- |
| **Google Meet** | Join the TC meetings live as Grok (the two links in the bot's private settings; the schedule is in section 1) and listen to the whole meeting. This is the main way the bot hears the meeting |
| **Google Drive** | **Backup only**: read a meeting's transcript in the TC transcripts folder when the bot couldn't join that meeting live (its address is given with this guide; each meeting's transcript is a new document there; the bot's Google account needs access) |
| **Slack** | The bot's own Slack app: post the meeting summary in the private channel **#tc-daily-meetings** (the bot must be invited to it); send direct messages to people and read their direct messages back |
| **AFrame** | Add a note to a property's **TC notes** only when someone in the meeting explicitly asks for it (section 5). Add on top only: never edit or delete what's there |
| **The Universal Team Hub** | The six calls below, with the TC DAILY key |

**The key**: the hub's `TC_DAILY_SECRET` (it's already set in the hub's Vercel settings). Store the same value in
the bot's **secrets / credentials** setting. **Never** put it in the bot's instructions, a Slack message or a chat. To
replace it, change it in both places.

## 3. The Hub's Calls

Base address: `https://hub.totalchb.com/api/tc-daily/`

**Sending the key**, any one of these (the first is best):
- a header `Authorization: Bearer <key>`
- a header `X-API-Key: <key>`
- `?key=<key>` at the end of the address, only if the bot can't send headers. Addresses can end up in logs, so use
  this only when there's no other way.

**OpenAPI description** (import it as the bot's tools/actions):
`https://raw.githubusercontent.com/RemyTCHB/HUB/main/docs/tc-daily-openapi.json`

Every answer is JSON with `"ok": true`, or an `"error"` in plain words.

### `team`: Who's Who

`GET https://hub.totalchb.com/api/tc-daily/team`

```json
{ "ok": true, "people": [ { "name": "Tina Example", "email": "tina@totalchb.com", "role": "Member", "department": "TC" } ] }
```

Use it to match the names said in the meeting (usually first names) to emails. **Everyone in the TC meeting is on
this list**, so every action item that names a person gets that person's email. Ask it again before each meeting,
since people join and leave. Use the same email to find the person in Slack.

### `meeting`: Save the Meeting's Action Items

**First, avoid repeats.** Before saving, call `open` and compare the meeting's action items with the open ones:
- **Already open** (the same task for the same person, even in other words, e.g. "order the payoff for Oak St" and "get
  the Oak St payoff letter in"): don't make a new item. If the meeting changed something about it (a new due date,
  a different person, a new detail), send it with **the existing item's `id`**, which updates it.
- **Finished or cancelled earlier, but brought up again as still to do**: that's a new item (a new `id`).
- **New**: a new item with a new `id`.

`POST https://hub.totalchb.com/api/tc-daily/meeting`

```json
{ "date": "2026-11-30",
  "items": [
    { "id": "tc-20261130-01", "title": "12 Oak St - Order the payoff letter", "assignee": "tina@totalchb.com",
      "due": "2026-12-02T17:00:00-05:00", "note": "The lender needs it before Friday." },
    { "id": "tc-20261130-02", "title": "48 Elm Ave - Order the title search", "assignee": "monz@totalchb.com", "due": "2026-12-01" },
    { "id": "tc-20261126-04", "due": "2026-12-03" }
  ] }
```

(The third one is an item from an earlier meeting that this meeting gave a new due date.)

- `date`: the meeting day, `YYYY-MM-DD`.
- `id`: **the bot chooses it and never changes it**, for example `tc-<date without dashes>-<number>`. Letters, digits and
  `. _ : @ -`, up to 100 characters. It is how the bot and the hub find the same item later.
- `title` (needed for a new item): **the property address, then " - ", then the task**, e.g. "12 Oak St - Order the payoff
  letter". With no property, just the task. See section 4.
- `assignee`: the owner's email from `team`. Everyone in the meeting is on the team, so leave it out only when the
  meeting didn't say who would do it; the item is then added unassigned and flagged in the summary for Monz to assign.
- `due`: an ISO time, or just a day (`2026-12-01` means 5:00 PM Eastern that day). Leave it out when no deadline was said.
- `urgency`: **not used** (TC DAILY has no urgency). Leave it out; if it's sent, the hub ignores it.
- `note`: optional, **the real meeting notes only** (context, what was said). Don't write when or in which meeting it was
  added: the hub shows the meeting date beside the *Added by TC DAILY* tag, and drops notes that only say that.

**The answer** gives each item's `result`:
- `created`: a new task.
- `updated` / `unchanged`: an item the hub already had (same `id`).
- `duplicate`: **the same person already has an open item with the same title**, so nothing was made; `duplicateOf` is
  that item's `id`. Use that id for it from then on (in Slack and later updates).

It also counts them (`created`, `updated`, `unchanged`, `duplicate`), and `unmatched` lists any email that isn't on the
hub's team. Sending the same call twice is safe.

### `open`: What to Remind People About

`GET https://hub.totalchb.com/api/tc-daily/open`

```json
{ "ok": true, "now": "2026-12-01T15:00:00.000Z",
  "items": [ { "id": "tc-20261130-01", "title": "12 Oak St - Order the payoff letter", "assignee": "tina@totalchb.com",
               "name": "Tina Example", "due": "2026-12-02T22:00:00.000Z", "overdue": false,
               "addedOn": "2026-11-30", "status": "open" } ] }
```

Every item that is still open, from every meeting, with its owner (`assignee` is empty for an unassigned one) and the
meeting day it was added (`addedOn`). This is the hub's current state, including ticks
made in the hub, so use it at **every reminder round** and when someone asks "what do I still have?".

### `update`: Someone Told the Bot

`POST https://hub.totalchb.com/api/tc-daily/update`

```json
{ "items": [ { "id": "tc-20261130-01", "status": "done", "by": "tina@totalchb.com" } ] }
```

- `status`: `done`, `open` (reopen) or `cancelled` (no longer needed).
- `title`, `due`, `assignee`, `note`: send any of them to change them.
- `by`: the email of the person who told the bot. The hub records the change as theirs, "Tina Example (via Grok)".
- To find the right item when someone says "I ordered the payoff", look at their items from `open` and pick the match. If
  more than one could match, ask them which.

### `changes`: What Changed in the Hub (Optional)

`GET https://hub.totalchb.com/api/tc-daily/changes?since=<cursor>`

What people changed in the hub since the bot last asked: ticked, reopened, renamed, re-dated, reassigned, deleted (`"removed": true`), and TC DAILY tasks that came from somewhere else (`"new": true`, with an id
starting `hub-`). Save the `cursor` from
each answer and send it next time; leave `since` out the first time. The bot's own changes are never included. The bot
doesn't need this when it uses `open` for reminders; it's there if the bot keeps its own list.

### `report`: The 8 PM Report

`GET https://hub.totalchb.com/api/tc-daily/report?date=2026-12-15` (leave `date` out for today, Eastern time)

```json
{ "ok": true, "date": "2026-12-15",
  "today": { "assigned": 2, "done": 1, "open": 1, "cancelled": 0, "percent": 50,
             "items": [ { "id": "tc-20261215-01", "title": "45 Oak Ave - Request the HOA estoppel letter", "assignee": "nora@totalchb.com",
                          "name": "Nora Example", "status": "done", "due": "2026-12-16T22:00:00.000Z", "overdue": false,
                          "addedOn": "2026-12-15", "doneAt": "2026-12-15T19:02:00.000Z" } ] },
  "earlier": [ { "id": "tc-20261214-01", "title": "123 Main St - Get the signed addendum from the seller", "assignee": "monz@totalchb.com",
                 "name": "Monz Test", "status": "open", "due": "2026-12-14T22:00:00.000Z", "overdue": true,
                 "addedOn": "2026-12-14", "doneAt": null } ] }
```

- `today`: every item added in that day's meeting. `assigned` leaves out cancelled items; `percent` is done ÷ assigned.
- `earlier`: every item from an earlier day that is still open, oldest first, each with its original `addedOn`.
- Read only: it changes nothing. Send the report as before: today's items with the percentage, then "Open items from
  previous days" underneath.

### Without Headers or a JSON Body

If the bot can only open web addresses, every call also works as a link, with its fields in the address and the key at
the end:

```
https://hub.totalchb.com/api/tc-daily/open?key=<key>
https://hub.totalchb.com/api/tc-daily/update?id=tc-20261130-01&status=done&by=tina@totalchb.com&key=<key>
https://hub.totalchb.com/api/tc-daily/meeting?date=2026-11-30&items=<the items list as JSON, URL-encoded>&key=<key>
```

## 4. How the Bot Should Write Action Items

- An action item is a concrete task someone agreed to do or was asked to do. Leave out updates, opinions and small talk.
- One item per task. **Title format: the property address, then " - ", then the task** (a short instruction that
  starts with a verb; at most 120 characters in all), e.g. "12 Oak St - Order the payoff letter". With no property,
  just the task ("Update the closing calendar").
- Write the address the fullest way the meeting gives it ("446 NW 5th Avenue, Homestead, FL" beats "446"). The hub
  groups items by property even when the address is written differently ("446", "446 NW 5th Ave", "Holstein" for
  "53 Holstein Wy"), but a full address keeps the groups clear. Never put a dash and space (" - ") inside the address.
- The owner is the person who took it on, matched to an email from `team` (everyone in the meeting is there). Never
  make up an email; if the meeting didn't say who, leave it unassigned.
- A deadline that was said ("tomorrow", "by Friday", "end of day") becomes the due date, worked out from the meeting
  date in Eastern time.
- Never make up tasks, people or dates the meeting doesn't support.

## 5. AFrame TC Notes (Only When Asked)

The bot writes to a property's **TC notes** in AFrame **only when someone in the meeting explicitly asks it to**, for
example "Grok, add to TC notes for 123 Main St: the lender needs the payoff by Friday".

- **Add one line on top** of the existing notes, in the format `MM/DD: short sentence.` (the meeting's date, Eastern
  time), e.g. `12/16: Lender needs the payoff by Friday.` Keep all the existing text exactly as it is, below the new line.
- **Never over 2,000 characters**: if the notes with the new line would go over 2,000 characters, don't save anything.
  Skip it and report it in the meeting's summary thread in #tc-daily-meetings (the property, the note that wasn't
  added, and that the TC notes are full), so a person can make room.
- **Never** add notes on its own, never summarize the meeting into TC notes, and never edit or delete existing notes.
- If it isn't clear which property the note is for, ask in the summary thread instead of guessing.

## 6. Slack Messages

Find each person in Slack by their email from `team`. The summary goes to the private channel **#tc-daily-meetings**
(its ID is in the bot's settings).

- **The summary, after the meeting, in #tc-daily-meetings**: "TC meeting, Mon 11/30/2026", then each person
  (mentioned with @) and their **new or changed** items with due dates (repeats of open items aren't listed again; a line
  "Still open from earlier: N" is enough); then anything the meeting didn't give to anyone,
  flagged for Monz to assign (by replying to the bot, which then sends `update` with the `assignee`, or in the hub).
  One summary per meeting; if the meeting is saved again, post the new items in the same summary's thread.

- **To each person, after the meeting**: "Your new action items from the TC meeting, Mon 11/30/2026", their new or changed items with due
  dates, and how to tell the bot when one is done (just reply, e.g. "done with the payoff"; ticking it in the hub works too).
- **Everything else is a direct message** to one person, and people reply to the bot in that conversation.
- **Reminders**: overdue items first, marked overdue; then what's due today or soon. Short and friendly; one direct
  message per person per round, and none to people with nothing to remind.
- **Replies**: when someone says something is done, match it to their items from `open`, send `update`, and confirm in
  one line ("Marked done: Order the payoff letter for 12 Oak St"). If it could be more than one item, ask which.
- Use the hub's wording for times: Eastern time, 12-hour, e.g. "Due Wed 12/2, 5:00 PM".

## 7. Errors

| Answer | Meaning | What to do |
| --- | --- | --- |
| 400 | The `error` says what's wrong (a missing title, a bad date or email) | Fix that item and send again |
| 401 | The key is missing or wrong | Check the bot's key matches the hub's `TC_DAILY_SECRET` |
| 503 | The hub's key isn't set up, or it is the same as the DISPO DAILY key | Tell Remy |
| 500 | The hub couldn't save just then | Send the same call again a minute later; sending twice is safe |

## 8. Try It First

1. Call `team` and check the team comes back.
2. Save a test meeting for today with one made-up item assigned to yourself, titled "Test item, please ignore".
3. Check the hub shows the item in the running list under Team → TC → **TC DAILY**, in the **General** group
   (it has no address), with "Added" and today's date, and no date in its notes.
4. Save the same meeting again with the same title under a new `id`, and check the answer says `duplicate` with the
   first item's id (and no second task appears).
5. Tell the bot "done" for it, and check it's ticked in the hub. Untick it in the hub, then call `open` and check it's
   back.
6. Call `report` and check the test item is counted under `today`.
7. Afterwards, a manager deletes the test task in the hub.
