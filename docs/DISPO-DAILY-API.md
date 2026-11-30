# DISPO DAILY: The API for Another Tool

**DISPO DAILY runs inside the hub** (Google Docs transcript → Grok → the hub → Slack): set it up with
[`DISPO-DAILY-BOT.md`](DISPO-DAILY-BOT.md). This page is only for connecting a different tool to the same meetings.

After each daily DISPO meeting, Grok sends the meeting's action items to the hub. The hub makes one task per meeting,
**DISPO DAILY - Mon 11/30/2026**, in the MGMT tab, tagged **Added by DISPO DAILY**, owned by Carlos, with one subtask
per action item owned by the person it belongs to. Everyone sees their own items in the hub and in their morning digest.

Grok does the reminding. The two stay in step:

- Someone ticks an item **in the hub**: Grok hears about it at its next check, stops reminding them, and marks it done on
  its list.
- Someone tells **Grok** they did it: Grok marks it done on its list and tells the hub, which ticks it off at once,
  recorded as "Sara Albert (via Grok)".
- The same for reopening an item, renaming it, changing its due date or its owner, and removing it, either side.

## 1. Setup

1. Make a long random secret (for example 48 random letters and digits). Never send it in a chat or an email.
2. **Hub:** Vercel → the hub project → Settings → Environment Variables → add `DISPO_DAILY_SECRET` with that value
   (Production), then Deployments → the latest → ⋯ → Redeploy.
3. **Grok:** store the same value as a secret in Grok's settings, for example `DISPO_DAILY_SECRET`.
4. Optional: `HUB_DISPO_DAILY_OWNER` in the hub's Vercel settings, to make someone other than carlos@totalchb.com the
   owner of the meeting tasks.

## 2. Every Call

One address for everything:

```
POST https://hub.totalchb.com/api/dispo-daily
Content-Type: application/json
X-Hub-Timestamp: <Unix time in seconds>
X-Hub-Signature: sha256=<HMAC-SHA256, hex, of "<timestamp>.<body>" with DISPO_DAILY_SECRET>
```

- Sign the **exact** body you send, byte for byte.
- The timestamp must be within 5 minutes of the real time, or the hub answers 401.
- People are always identified by their **@totalchb.com email**, the one they sign in to the hub with.
- Every item has an **id that Grok chooses and never changes** (letters, digits and `. _ : @ -`, up to 100 characters),
  for example `dd-20261130-01`. It is how both sides find the same item later.
- Times are ISO 8601 (`2026-12-02T17:00:00-05:00`). A due date given as just a day (`2026-12-02`) means 5:00 PM
  Eastern that day. Dates of meetings are `YYYY-MM-DD`, the day the meeting happened (Eastern).
- Any call can be sent again safely: the same meeting or the same change twice does nothing more the second time.

Python:

```python
import hashlib, hmac, json, os, time, requests

URL = "https://hub.totalchb.com/api/dispo-daily"
SECRET = os.environ["DISPO_DAILY_SECRET"]

def hub(payload):
    body = json.dumps(payload, separators=(",", ":"))
    ts = str(int(time.time()))
    sig = "sha256=" + hmac.new(SECRET.encode(), f"{ts}.{body}".encode(), hashlib.sha256).hexdigest()
    r = requests.post(URL, data=body.encode(), timeout=30, headers={
        "Content-Type": "application/json", "X-Hub-Timestamp": ts, "X-Hub-Signature": sig})
    r.raise_for_status()
    return r.json()
```

Node:

```js
const crypto = require('crypto');
async function hub(payload) {
  const body = JSON.stringify(payload), ts = String(Math.floor(Date.now() / 1000));
  const sig = 'sha256=' + crypto.createHmac('sha256', process.env.DISPO_DAILY_SECRET).update(ts + '.' + body).digest('hex');
  const r = await fetch('https://hub.totalchb.com/api/dispo-daily', { method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'X-Hub-Timestamp': ts, 'X-Hub-Signature': sig } });
  if (!r.ok) throw new Error(r.status + ' ' + await r.text());
  return r.json();
}
```

## 3. After the Meeting: `meeting`

Send the meeting's action items. The first call for a date creates that day's task; later calls for the same date add
new items and update the ones already there (fields left out stay as they are).

```json
{
  "action": "meeting",
  "date": "2026-11-30",
  "items": [
    { "id": "dd-20261130-01", "title": "Send comps to the buyer for 12 Oak St", "assignee": "sara@totalchb.com",
      "due": "2026-12-02T17:00:00-05:00", "note": "The buyer asked twice." },
    { "id": "dd-20261130-02", "title": "Order the title search for 48 Elm Ave", "assignee": "monz@totalchb.com",
      "due": "2026-12-01" }
  ]
}
```

| Field | | |
| --- | --- | --- |
| `id` | required | Grok's id for the item |
| `title` | required for a new item | The action item, up to 300 characters |
| `assignee` | optional | The person's email. An email that isn't in the hub's Team Members comes back in `unmatched`, and the item is added unassigned so nothing is lost |
| `due` | optional | ISO time or `YYYY-MM-DD` |
| `note` | optional | Added to the item's notes |
| `status` | optional | `open` (the default), `done` or `cancelled` |

Up to 200 items per call. Answer:

```json
{ "ok": true, "task": "dd-2026-11-30", "title": "DISPO DAILY - Mon 11/30/2026", "created": true,
  "items": [ { "id": "dd-20261130-01", "status": "open", "title": "Send comps to the buyer for 12 Oak St",
               "assignee": "sara@totalchb.com", "due": "2026-12-02T22:00:00.000Z" } ],
  "unmatched": [] }
```

## 4. When Someone Tells Grok: `update`

Change items that are already in the hub. `by` is the email of the person who told Grok; the hub records the change as
theirs, "via Grok".

```json
{ "action": "update",
  "items": [ { "id": "dd-20261130-01", "status": "done", "by": "sara@totalchb.com" } ] }
```

| Field | |
| --- | --- |
| `id` | required |
| `status` | `done`, `open` (reopen) or `cancelled` (removed from the list; it stays visible as cancelled) |
| `title`, `assignee`, `due`, `note` | optional, to change them |
| `by` | optional, the email of the person who asked |

Answer: `{ "ok": true, "items": [ … each item's state, as above … ], "notFound": [ids the hub doesn't have], "unmatched": [emails] }`.

## 5. Checking the Hub: `changes`

Every 2 hours from 8 AM to 8 PM Eastern (8, 10, 12, 2, 4, 6, 8), ask what changed in the hub since last time:

```json
{ "action": "changes", "since": "1795889410123" }
```

- `since` is the `cursor` from the previous answer. Save it after you have handled the changes. The very first time,
  leave it out: you get the last 24 hours.
- If `more` is `true`, ask again straight away with the new cursor.
- If a call fails, ask again with the same cursor: nothing is lost.

Answer:

```json
{ "ok": true, "cursor": "1795896612001", "more": false,
  "changes": [
    { "id": "dd-20261130-01", "date": "2026-11-30", "task": "DISPO DAILY - Mon 11/30/2026",
      "title": "Send comps to the buyer for 12 Oak St", "assignee": "sara@totalchb.com",
      "due": "2026-12-02T22:00:00.000Z", "status": "done", "removed": false, "new": false,
      "changedAt": "2026-11-30T19:05:00.000Z", "changedBy": "Sara Albert" }
  ] }
```

What to do with each change:

| Change | Grok |
| --- | --- |
| `status` `done` | Stop reminding; mark it done on the reminder list |
| `status` `open` | Reopened in the hub: start reminding again |
| `status` `cancelled`, or `removed` `true` | Taken off in the hub: stop reminding and drop it |
| A different `title`, `due` or `assignee` | Update the reminder (a new assignee: remind the new person instead) |
| `new` `true` | Someone added an item to a DISPO DAILY task in the hub. Its id starts with `hub-`; start tracking it under that id (you can `update` it with that id) |
| `assignee` `""` | The item has no owner in the hub, or its owner isn't in Team Members |

Each change gives the item's full current state, so Grok can simply replace what it has with it. Changes Grok itself
made through `meeting` or `update` are never sent back.

## 6. Errors

| Answer | Meaning | What to do |
| --- | --- | --- |
| 400 | The message explains what's wrong with the request (a missing title, a bad date or email, an unknown action) | Fix the request |
| 401 | Bad signature: the secret differs from the hub's, the body changed after signing, or the clock is more than 5 minutes off | Check the secret and the signing |
| 503 | `DISPO_DAILY_SECRET` isn't set in the hub yet | Add it in Vercel and redeploy |
| 500 | The hub couldn't save just then | Send the same call again a little later |

## 7. Good To Know

- A tick in the hub reaches Grok at its next check, so someone who ticks an item at 9:05 AM may still get a reminder
  before Grok's 10 AM check. Ticks through Grok reach the hub at once.
- One task per meeting day. A second meeting the same day adds to that day's task.
- The hub sends no reminders for these items itself; they do appear in each person's 8 AM Daily Digest email.
