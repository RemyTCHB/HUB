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

test('a failure logs the step, the Google error and the service account email, never the key', async () => {
  const op = fs.readFileSync(path.join(__dirname, '..', 'api', '_lib', 'hubops', 'relink-photos.js'), 'utf8');
  ['listing Storage files (avatars/)', 'reading meta/directory', 'setting file metadata (download token)', 'Firestore transaction (writing photo links)']
    .forEach(s => assert.ok(op.includes("step = '" + s + "'"), s));
  assert.match(op, /console\.error\('relink-photos failed at step:', step, '\| service account:', serviceAccount\(\), '\| bucket:', BUCKET, '\| google error:', JSON\.stringify\(googleError\(e\)\)\)/);
  assert.doesNotMatch(op, /private_key/, 'the key is never read for the log');
  // Run the failure path for real: Storage refuses the listing.
  const saved = process.env.HUB_FIREBASE_SERVICE_ACCOUNT;
  process.env.HUB_FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ client_email: 'hub-sa@example.iam.gserviceaccount.com', private_key: 'SECRET-KEY-TEXT' });
  const hub = require('../api/_lib/hub');
  const fakeApp = { auth: () => ({ verifyIdToken: async () => ({ email: 'ai@totalchb.com' }) }),
    storage: () => ({ bucket: () => ({ getFiles: async () => { const e = new Error('hub-sa@example.iam.gserviceaccount.com does not have storage.objects.list access'); e.code = 403; e.errors = [{ reason: 'forbidden', domain: 'global', message: 'no list access' }]; throw e; } }) }) };
  const realApp = hub.app; hub.app = () => fakeApp;
  delete require.cache[require.resolve('../api/_lib/hubops/relink-photos')];
  const handler = require('../api/_lib/hubops/relink-photos');
  const logs = [], realErr = console.error; console.error = (...a) => logs.push(a.join(' '));
  try {
    const { Readable } = require('stream'); const req = Readable.from([Buffer.from('{}')]); req.method = 'POST'; req.headers = { authorization: 'Bearer x' };
    const out = await new Promise(res => { const r = { statusCode: 200, setHeader() {}, end: b => res({ code: r.statusCode, body: JSON.parse(b) }) }; handler(req, r); });
    assert.equal(out.code, 500);
    assert.equal(out.body.error, 'Could not relink the photos (listing Storage files (avatars/)). Try again.');
    const line = logs.join('\n');
    assert.match(line, /failed at step: listing Storage files \(avatars\/\)/);
    assert.match(line, /service account: hub-sa@example\.iam\.gserviceaccount\.com/);
    assert.match(line, /"code":403/); assert.match(line, /"reason":"forbidden"/); assert.match(line, /storage\.objects\.list/);
    assert.doesNotMatch(line, /SECRET-KEY-TEXT/, 'the key never reaches the log');
  } finally {
    console.error = realErr; hub.app = realApp; delete require.cache[require.resolve('../api/_lib/hubops/relink-photos')];
    if (saved === undefined) delete process.env.HUB_FIREBASE_SERVICE_ACCOUNT; else process.env.HUB_FIREBASE_SERVICE_ACCOUNT = saved;
  }
});
