// node --test tests/   (Team Members never overwrites the directory from a stand-in copy; made-up people)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { dsSame, dsChanges } = require('../api/_lib/dirsave');

const base = {
  'ada@example.com': { name: 'Ada Test', role: 'member', dept: 'TC', sees: ['TC'], deptView: false, order: 1, photo: 'https://x/ada.jpg' },
  'ben@example.com': { name: 'Ben Mock', role: 'lead', dept: 'DISPO', sees: ['DISPO', 'TC'], deptView: true, order: 2, photo: 'https://x/ben.jpg' },
  'cy@example.com': { name: 'Cy Sample', role: 'member', dept: 'OPS', sees: ['OPS'], deptView: false, order: 3 },
};
const clone = v => JSON.parse(JSON.stringify(v));

test('nothing changed: nothing to write, whatever the key order', () => {
  const next = clone(base); next['ada@example.com'] = { order: 1, photo: 'https://x/ada.jpg', deptView: false, sees: ['TC'], dept: 'TC', role: 'member', name: 'Ada Test' };
  const ch = dsChanges(base, next);
  assert.equal(ch.any, false); assert.deepEqual(ch.set, {}); assert.deepEqual(ch.del, []);
  assert.equal(dsSame({ a: 1, b: undefined }, { a: 1 }), true);
  assert.equal(dsSame({ sees: ['TC', 'DISPO'] }, { sees: ['DISPO', 'TC'] }), false, 'order of a list still counts');
});

test('only the people changed, added or removed are written', () => {
  const next = clone(base);
  next['cy@example.com'].role = 'lead';
  next['dee@example.com'] = { name: 'Dee Demo', role: 'member', dept: 'ACQ', sees: ['ACQ'], deptView: false, order: 4 };
  delete next['ben@example.com'];
  const ch = dsChanges(base, next);
  assert.deepEqual(Object.keys(ch.set).sort(), ['cy@example.com', 'dee@example.com']);
  assert.deepEqual(ch.del, ['ben@example.com']);
  assert.equal(ch.set['cy@example.com'].role, 'lead');
  assert.ok(!('ada@example.com' in ch.set), 'Ada and her photo are not touched');
});

test('a stand-in copy can no longer wipe people or photos', () => {
  // The bug: a browser with no real directory opened Team Members on the starter list and saved it over the real one.
  // Now Team Members opens only from the server's copy, and even a draft missing a photo only rewrites that person.
  const next = clone(base); delete next['ben@example.com'].photo;
  const ch = dsChanges(base, next);
  assert.deepEqual(Object.keys(ch.set), ['ben@example.com']); assert.deepEqual(ch.del, []);
  assert.equal(dsChanges(null, {}).any, false);
});

const page = fs.readFileSync(path.join(__dirname, '..', 'app', 'app.dc.html'), 'utf8');
const between = (s, a, b) => { const i = s.indexOf(a); return s.slice(i, s.indexOf(b, i) + b.length); };

test('the page keeps the same save code', () => {
  const lib = fs.readFileSync(path.join(__dirname, '..', 'api', '_lib', 'dirsave.js'), 'utf8');
  const A = '// DIR-SAVE-START', B = '// DIR-SAVE-END';
  assert.ok(page.includes(A) && page.includes(B));
  assert.equal(between(page, A, B), between(lib, A, B));
});

test('the page never seeds or saves the directory from a stand-in', () => {
  const listener = between(page, "ls.push(db.doc('meta/directory').onSnapshot(", "loaded('dir', { dir });");
  assert.match(listener, /onSnapshot\(MD,/, 'the server\'s answer is delivered even when it matches the cache');
  assert.match(listener, /!d\.exists && fromServer\(d\) && this\.isMgr\(key\)/, 'seeds only when the server says there is none');
  assert.match(listener, /if \(!d\.exists\) return loaded\('dir', \{\}\);/, 'a missing directory is never replaced by the starter list');
  assert.doesNotMatch(listener, /: DEFAULT_DIRECTORY;/);
  assert.match(page, /const fromServer = d => !d\.metadata\.fromCache && !d\.metadata\.hasPendingWrites;/);
  assert.match(page, /if \(fromServer\(d\)\) this\._srv\.dir = dir;/);
  const open = between(page, '  openPeople = () => {', '  };');
  assert.match(open, /if \(!srv\.dir \|\| !srv\.mgrs \|\| !srv\.adms\)/, 'Team Members waits for the server');
  assert.match(open, /dir: cp\(srv\.dir\)/);
  const save = between(page, '  savePeople = () => {', "this.say('No changes to save'); }");
  assert.doesNotMatch(save, /b\.set\(this\.db\.doc\('meta\/directory'\)/, 'never overwrites the whole directory');
  assert.match(save, /b\.update\(this\.db\.doc\('meta\/directory'\), \.\.\.fieldsOf\('people', dch\)\)/);
  assert.match(save, /dsChanges\(base\.cos, pd\.cos\)/, 'company access: only what changed');
  assert.match(page, /if \(this\.state\.cloud !== 'ready' \|\| !this\._meta \|\| !this\._meta\.dir \|\| !this\._srv \|\| !this\._srv\.dir\) return;/, 'task members only from the server\'s directory');
});
