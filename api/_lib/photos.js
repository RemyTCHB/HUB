// Relink profile photos (owner 2026-12-21): Team Members' photos live in Storage at avatars/<email>/<file>.jpg and the
// directory keeps a link to one. When the directory loses its links, each person gets their newest photo back.
const BUCKET = process.env.HUB_STORAGE_BUCKET || 'universal-task-tracker.firebasestorage.app';

// The link Firebase Storage itself makes (getDownloadURL) from the file's download token.
const photoUrl = (bucket, name, token) => 'https://firebasestorage.googleapis.com/v0/b/' + bucket + '/o/' + encodeURIComponent(name) + '?alt=media&token=' + token;

// files: [{ name, at (ms), token }] → { email: newest file } for images under avatars/<email>/.
function newestPhotos(files) {
  const out = {};
  (files || []).forEach(f => {
    const m = /^avatars\/([^/]+)\/[^/]+$/.exec(String(f.name || '')); if (!m) return;
    const k = m[1].toLowerCase(), cur = out[k];
    if (!cur || (f.at || 0) > (cur.at || 0)) out[k] = f;
  });
  return out;
}

// What to relink: people in the directory with no photo who have one in Storage. noEntry: folders for people who
// aren't in the directory (re-add them in Team Members, then run it again). already: people who still have a photo.
function relinkPlan(people, newest) {
  people = people || {}; const link = [], noEntry = []; let already = 0;
  Object.keys(newest || {}).sort().forEach(k => {
    if (!people[k]) return noEntry.push(k);
    if (people[k].photo) { already++; return; }
    link.push({ email: k, name: people[k].name || k, file: newest[k] });
  });
  return { link, noEntry, already };
}

module.exports = { BUCKET, photoUrl, newestPhotos, relinkPlan };
