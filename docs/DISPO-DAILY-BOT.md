# DISPO DAILY Bot: Setup

The hub runs the DISPO DAILY bot, with Grok as its brain:

1. **The meeting ends.** Its transcript is saved in Google Docs. A small Google Apps Script sees the new transcript
   (it checks every 15 minutes) and sends it to the hub.
2. **Grok reads it.** The hub gives the transcript to Grok (xAI), which lists the action items and who owns each one.
3. **The hub saves it**: **DISPO DAILY - Mon 11/30/2026** in the MGMT tab, tagged *Added by DISPO DAILY*, owned by
   Carlos, one subtask per action item, owned by its person.
4. **Slack**: the DISPO DAILY bot posts the meeting's list in your DISPO channel, person by person (anything Grok couldn't
   assign is flagged), and sends each person their own items with a **Done** button.
5. **Every 2 hours, 8 AM to 8 PM, every day**, the bot checks what's still open:
   - **8 AM**: everyone with open items gets their whole list.
   - **10, 12, 2, 4, 6, 8**: only people with something **overdue or due before the next check** get a reminder.
6. **Done either way, both update**: tapping **Done** in Slack ticks it in the hub ("Sara Albert (via Slack)"), and ticking
   it in the hub means the bot stops reminding. Both change the same task, so there's nothing to wait for. **Reopen**
   in Slack (or unticking in the hub) brings it back.

Only the item's owner or a manager can tick an item from Slack. Fix a wrong owner, title or due date in the hub; the
reminders follow it.

## What You Set Up (About 20 Minutes)

Every key and secret goes into **Vercel → the hub project → Settings → Environment Variables** (Production), never
into a chat. After adding them all, **redeploy** the hub (Deployments → the latest → ⋯ → Redeploy).

| Setting | What | From |
| --- | --- | --- |
| `DISPO_DAILY_SECRET` | Already added | You |
| `XAI_API_KEY` | Grok's key | Step 1 |
| `SLACK_BOT_TOKEN` | The Slack bot's token (starts `xoxb-`) | Step 2 |
| `SLACK_SIGNING_SECRET` | Proves a button tap came from Slack | Step 2 |
| `SLACK_DISPO_CHANNEL` | The channel the meeting lists go to (its ID, like `C0123ABCD`) | Step 3 |
| `DISPO_DAILY_REMIND` | `true` turns on the 2-hourly reminders | Step 5 |
| `CRON_SECRET` | Already added (for the Daily Digest) | You |
| `XAI_MODEL` | Optional: a different Grok model (default `grok-4`) | xAI |
| `HUB_DISPO_DAILY_OWNER` | Optional: the meeting task's owner (default carlos@totalchb.com) | You |

### Step 1: Grok's Key (xAI)

1. Go to **console.x.ai** and sign in with the company's account.
2. Add billing if it asks (each meeting costs a few cents).
3. **API Keys → Create API Key**. Name it `Universal Team Hub`.
4. Copy the key into Vercel as `XAI_API_KEY`.

### Step 2: The Slack App

1. Go to **api.slack.com/apps → Create New App → From a manifest**, and pick your workspace.
2. Choose **JSON**, delete what's there, paste this, then **Next → Create**:

```json
{
  "display_information": {
    "name": "DISPO DAILY",
    "description": "Action items from the daily DISPO meeting, with reminders. Part of the Universal Team Hub.",
    "background_color": "#4d458a"
  },
  "features": { "bot_user": { "display_name": "DISPO DAILY", "always_online": true } },
  "oauth_config": { "scopes": { "bot": ["chat:write", "im:write", "users:read", "users:read.email"] } },
  "settings": {
    "interactivity": { "is_enabled": true, "request_url": "https://hub.totalchb.com/api/slack" },
    "org_deploy_enabled": false, "socket_mode_enabled": false, "token_rotation_enabled": false
  }
}
```

3. **Install App → Install to Workspace → Allow.**
4. Copy the **Bot User OAuth Token** (starts `xoxb-`) into Vercel as `SLACK_BOT_TOKEN`.
5. **Basic Information → App Credentials → Signing Secret → Show**, and copy it into Vercel as `SLACK_SIGNING_SECRET`.
6. Optional: under **Basic Information → Display Information**, add the TCHB round icon as the app icon.

### Step 3: The DISPO Channel

1. In Slack, use your DISPO channel (or create one, e.g. `#dispo-daily`).
2. In the channel, type `/invite @DISPO DAILY` so the bot can post there.
3. Click the channel's name; at the bottom of **About** is the **Channel ID**. Copy it into Vercel as `SLACK_DISPO_CHANNEL`.

Everyone the bot should message must use the **same email in Slack as in the hub** (their @totalchb.com address).

### Step 4: The Google Apps Script (Sends Each Transcript)

Do this signed in to the Google account whose Drive gets the meeting transcripts (normally the meeting's organizer;
Google Meet saves them in **My Drive → Meet Recordings**).

1. Open the transcripts folder in Drive and copy the part of its address after `/folders/`. That's the **folder ID**.
2. Go to **script.google.com → New project**, name it `DISPO DAILY Transcripts`.
3. Replace everything in the editor with the contents of
   [`docs/dispo-daily-transcripts.gs`](dispo-daily-transcripts.gs), then **Save**.
4. **Project Settings (the gear) → Script properties → Add script property**, three times:
   - `DISPO_DAILY_SECRET`: the same value you put in Vercel.
   - `FOLDER_ID`: the folder ID from step 1.
   - `NAME_MUST_INCLUDE`: words every DISPO transcript's name contains, comma separated. The default is
     `DISPO,Transcript`, which matches Google Meet names like "DISPO Daily (2026-11-30 09:00 GMT-5) - Transcript". Change it
     if your meeting has another name.
5. Back in the editor, choose **setup** in the function menu and click **Run**. Allow access when Google asks (it needs
   to read the folder's Docs and call the hub).

From then on it checks every 15 minutes. It sends a transcript once it hasn't changed for 10 minutes, and each one only
once. Its log is under **Executions** in the script.

### Step 5: Turn On the Reminders

Add `DISPO_DAILY_REMIND` = `true` in Vercel and redeploy. Without it, meetings still become tasks and Slack messages,
but the 2-hourly reminders stay off.

## Try It First

1. In the transcripts folder, create a Google Doc named **DISPO Test Transcript** with a short made-up meeting, for
   example: *"Carlos: Sara, please send the comps to the buyer for 1 Test Street by Friday. Monz, can you order the title
   search for 2 Sample Ave tomorrow?"* (repeat a few lines so it's at least a paragraph).
2. Wait up to 25 minutes (10 minutes after your last edit, plus the next 15-minute check). Or open the script and run
   **checkTranscripts** by hand once 10 minutes have passed.
3. You should see: **DISPO DAILY - <today>** in the hub's MGMT tab, the list in the DISPO channel, and Sara and Monz
   each with a Slack message with Done buttons.
4. Tap **Done** on one item, then check it's ticked in the hub.
5. Afterwards, delete the test task in the hub (a manager can) and the test Doc.

## If Something Goes Wrong

- **Nothing happens after a meeting**: open the script → **Executions**. "The hub answered 401" means the secret differs
  from Vercel's. Nothing listed means the transcript's name doesn't match `NAME_MUST_INCLUDE`, or it's in another
  folder.
- **The DISPO channel says it couldn't turn the meeting into tasks**: the message says why. "check XAI_API_KEY" means the
  xAI key is missing or wrong. It tries again at the script's next check.
- **Someone gets no Slack messages**: their Slack email differs from their hub email, or Grok left their items
  unassigned. Assign them in the hub.
- **A Done tap says "only … or a manager can change this item"**: it isn't theirs. The owner or a manager can tick it,
  or anyone can in the hub.
- **An item went to the wrong person**: change the owner in the hub; the reminders follow.

## What Grok Is Told

The hub sends Grok the meeting date, the team list (names, emails, roles, departments) and the transcript, with these
instructions (kept in `api/_lib/grok.js`; ask to change them, e.g. to word the action items differently):

> You read the transcript of Total Cash Home Buyers' daily DISPO meeting (dispositions: selling and closing the houses
> the company has bought) and list its action items.
> - An action item is a concrete task someone agreed to do or was asked to do. Leave out updates, opinions and small talk.
> - One item per task. Write the title as a short instruction that starts with a verb (at most 120 characters), and
>   include the property address or buyer when the meeting named one, e.g. "Send comps to the buyer for 12 Oak St".
> - assignee_email: the email of the team member who owns it, chosen from the team list. Leave it empty when nobody was
>   named or you are not sure who was meant. Never invent an email.
> - due: when a deadline was said, resolve it against the meeting date (Eastern time). Leave it empty when none was said.
> - note: one short line of useful context, or nothing.
> - Never make up tasks, people or dates that the transcript doesn't support.

Nothing else goes to xAI: no deals from the hub, no passwords.

## For Other Tools

The bot above needs none of this, but another tool can also send meetings and read changes through the signed API in
[`DISPO-DAILY-API.md`](DISPO-DAILY-API.md).
