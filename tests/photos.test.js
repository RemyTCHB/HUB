// node --test tests/   (Relink Photos: each person's newest photo from Storage; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { photoUrl, newestPhotos, relinkPlan } = require('../api/_lib/photos');

const files = [
  { name: 'avatars/ada@example.com/old.jpg', at: 1000, token: 't1' },
  { name: 'avatars/ada@example.com/new.jpg', at: 5000, token: 't2' },
  { name: 'avatars/ben@example.com/b.jpg', at: 2000, token: 't3' },
  { name: 'avatars/gone@example.com/g.jpg', at: 3000, token: 't4' },
  { name: 'avatars/cy@example.com/c.jpg', at: 4000, token: '' },
  { name: 'files/tchb/t1/not-a-photo.pdf', at: 9000, token: 'x' },
  { name: 'avatars/stray.jpg', at: 9000, token: 'x' },
];

test('the newest photo in each person\'s folder', () => {
  const n = newestPhotos(files);
  assert.deepEqual(Object.keys(n).sort(), ['ada@example.com', 'ben@example.com', 'cy@example.com', 'gone@example.com']);
  assert.equal(n['ada@example.com'].name, 'avatars/ada@example.com/new.jpg');
});

test('only people in Team Members with no photo get one; nobody is added', () => {
  const people = { 'ada@example.com': { name: 'Ada Test' }, 'ben@example.com': { name: 'Ben Mock', photo: 'https://keep/me.jpg' }, 'cy@example.com': { name: 'Cy Sample', photo: '' }, 'dee@example.com': { name: 'Dee Demo' } };
  const plan = relinkPlan(people, newestPhotos(files));
  assert.deepEqual(plan.link.map(x => x.email), ['ada@example.com', 'cy@example.com']);
  assert.equal(plan.link[0].file.name, 'avatars/ada@example.com/new.jpg');
  assert.equal(plan.already, 1, 'Ben keeps his photo');
  assert.deepEqual(plan.noEntry, ['gone@example.com'], 'a folder for someone not in Team Members is only reported');
});

test('the link is the one Firebase Storage makes', () => {
  assert.equal(photoUrl('b.example', 'avatars/ada@example.com/new.jpg', 'tok'),
    'https://firebasestorage.googleapis.com/v0/b/b.example/o/avatars%2Fada%40example.com%2Fnew.jpg?alt=media&token=tok');
});

test('Remy and ai@ only, preview first, never replaces a photo', () => {
  const op = fs.readFileSync(path.join(__dirname, '..', 'api', '_lib', 'hubops', 'relink-photos.js'), 'utf8');
  const who = l => JSON.parse(l.replace(/'/g, '"'));
  assert.deepEqual(who(/const RELINKERS = (\[[^\]]*\])/.exec(op)[1]), ['systems@totalchb.com', 'ai@totalchb.com'], 'Remy and ai@, nobody else');
  assert.match(op, /if \(!RELINKERS\.includes\(personKey\(String\(claims\.email \|\| ''\)\.toLowerCase\(\)\)\) \|\| claims\.imp\) return send\(res, 403/, 'everyone else, and Login As, refused');
  const page = fs.readFileSync(path.join(__dirname, '..', 'app', 'app.dc.html'), 'utf8');
  assert.deepEqual(who(/const RELINKERS = (\[[^\]]*\])/.exec(page)[1]), ['systems@totalchb.com', 'ai@totalchb.com'], 'the page shows the button to the same people');
  assert.match(page, /pdRelink: RELINKERS\.includes\(this\._key\) && !this\._imp/);
  assert.match(op, /if \(!p\.apply\)/);
  assert.match(op, /people\[x\.email\] && !people\[x\.email\]\.photo/, 'checked again inside the write');
  assert.match(op, /tx\.update\(dirRef/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'api', 'hub', '[op].js'), 'utf8'), /'relink-photos': \(\) => require\('\.\.\/_lib\/hubops\/relink-photos'\)/);
});
