/**
 * DISPO DAILY: sends each new DISPO meeting transcript from Google Docs to the Universal Team Hub, which has Grok list
 * the action items, creates "DISPO DAILY - <date>" and posts it in Slack. Setup: docs/DISPO-DAILY-BOT.md.
 *
 * Script properties (Project Settings → Script properties), never in this file:
 *   DISPO_DAILY_SECRET   the same value as the hub's DISPO_DAILY_SECRET (Vercel)
 *   FOLDER_ID            the Drive folder the transcripts are saved in (e.g. "Meet Recordings"); the part of the
 *                        folder's address after /folders/
 *   NAME_MUST_INCLUDE    words every transcript's name contains, comma separated (default: DISPO,Transcript)
 *
 * Run setup() once: it checks every 15 minutes from then on. A doc is sent once it hasn't changed for 10 minutes.
 */
const HUB_URL = 'https://hub.totalchb.com/api/dispo-daily';

function setup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'checkTranscripts').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('checkTranscripts').timeBased().everyMinutes(15).create();
  checkTranscripts();
}

function checkTranscripts() {
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty('DISPO_DAILY_SECRET'), folderId = props.getProperty('FOLDER_ID');
  if (!secret || !folderId) throw new Error('Set DISPO_DAILY_SECRET and FOLDER_ID in Script properties first.');
  const words = (props.getProperty('NAME_MUST_INCLUDE') || 'DISPO,Transcript').split(',').map(w => w.trim().toLowerCase()).filter(String);
  const sent = JSON.parse(props.getProperty('SENT') || '[]');
  const now = Date.now(), files = DriveApp.getFolderById(folderId).getFilesByType(MimeType.GOOGLE_DOCS);
  while (files.hasNext()) {
    const f = files.next(), id = f.getId(), name = f.getName();
    if (sent.indexOf(id) >= 0) continue;
    if (now - f.getDateCreated().getTime() > 3 * 86400e3) continue;          // only the last three days
    if (!words.every(w => name.toLowerCase().indexOf(w) >= 0)) continue;
    if (now - f.getLastUpdated().getTime() < 10 * 60e3) continue;             // still being written
    const text = DocumentApp.openById(id).getBody().getText();
    if (text.trim().length < 200) continue;
    const body = JSON.stringify({ action: 'transcript', doc: id, title: name, url: f.getUrl(), text: text,
      date: Utilities.formatDate(f.getDateCreated(), 'America/New_York', 'yyyy-MM-dd') });
    const ts = String(Math.floor(Date.now() / 1000));
    const mac = Utilities.computeHmacSha256Signature(ts + '.' + body, secret, Utilities.Charset.UTF_8);
    const sig = 'sha256=' + mac.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
    const r = UrlFetchApp.fetch(HUB_URL, { method: 'post', contentType: 'application/json; charset=utf-8', payload: body, muteHttpExceptions: true,
      headers: { 'X-Hub-Timestamp': ts, 'X-Hub-Signature': sig } });
    const code = r.getResponseCode();
    if (code === 200 || code === 202) { sent.push(id); props.setProperty('SENT', JSON.stringify(sent.slice(-200))); console.log('Sent ' + name); }
    else console.error('The hub answered ' + code + ' for ' + name + ': ' + r.getContentText().slice(0, 300));
  }
}
