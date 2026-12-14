// Admins (owner, 2026-12-14): Manager powers in every department, but no MGMT tasks. Made-up people only.
const test = require('node:test');
const assert = require('node:assert');
const { deleteRule, passwordsFor } = require('../api/_lib/deletes');
const { teamFor } = require('../api/_lib/titleagent');

const people = {
  'boss@totalchb.com': { name: 'Boss Test', role: 'manager', order: 1 },
  'adm@totalchb.com': { name: 'Adm Test', role: 'admin', order: 2 },
  'adm2@totalchb.com': { name: 'Adm Two', role: 'admin', order: 3 },
  'lead@totalchb.com': { name: 'Lead Test', role: 'lead', dept: 'TC', sees: ['TC'], deptView: true, order: 4 },
  'mem@totalchb.com': { name: 'Mem Test', role: 'member', dept: 'DISPO', sees: ['DISPO'], order: 5 },
  'loose@totalchb.com': { name: 'Loose Test', role: 'member', dept: '', order: 6 },
};
const managers = ['boss@totalchb.com'], admins = ['adm@totalchb.com', 'adm2@totalchb.com'];
const keyOfName = n => Object.keys(people).find(k => people[k].name === n) || '';
const rule = (me, list, kind = 'task', task = { owner: '', members: [] }) => deleteRule({ me, kind, list, task, people, managers, admins, keyOfName, hasOwnPassword: false });

test('an admin deletes in departments as a manager does, with that department\'s password', () => {
  assert.deepEqual(rule('adm@totalchb.com', 'mem@totalchb.com'), { need: 'lead', dept: 'DISPO' });
  assert.deepEqual(rule('adm@totalchb.com', 'lead@totalchb.com', 'sub'), { need: 'sub', dept: 'TC' });
  assert.deepEqual(rule('adm@totalchb.com', 'adm@totalchb.com'), { need: 'confirm' }, 'their own list');
});
test('an admin can\'t touch MGMT tasks or managers\' and other admins\' lists', () => {
  assert.match(rule('adm@totalchb.com', '').refuse, /can't see/);
  assert.match(rule('adm@totalchb.com', 'boss@totalchb.com').refuse, /can't see/);
  assert.match(rule('adm@totalchb.com', 'adm2@totalchb.com').refuse, /can't see/);
  assert.deepEqual(rule('boss@totalchb.com', ''), { need: 'confirm' }, 'managers still delete MGMT tasks');
  assert.doesNotMatch(rule('boss@totalchb.com', 'adm@totalchb.com').refuse || '', /can't see/, 'managers see admins\' lists');
});
test('admins see every department\'s delete passwords, like managers', () => {
  const conf = { leads: { TC: 'a', DISPO: 'b' }, subtasks: { TC: 'c' } };
  assert.equal(passwordsFor({ me: 'adm@totalchb.com', people, managers, admins, conf }).rows.length, 2);
  assert.equal(passwordsFor({ me: 'mem@totalchb.com', people, managers, admins, conf }).rows.length, 0);
});
test('the whole team for the other apps: Managers, Admins, departments, No Department', () => {
  const all = teamFor(people, managers, ['TC'], { admins, all: true });
  assert.deepEqual(all.map(p => [p.email.split('@')[0], p.role]), [['boss', 'manager'], ['adm', 'admin'], ['adm2', 'admin'], ['lead', 'lead'], ['mem', 'member'], ['loose', 'member']]);
  assert.deepEqual(all[3].sees, ['TC']); assert.equal(all[3].deptView, true); assert.equal(all[1].dept, '');
  const old = teamFor(people, managers, ['TC'], { admins });
  assert.deepEqual(old.map(p => [p.email.split('@')[0], p.role]), [['boss', 'manager'], ['adm', 'manager'], ['adm2', 'manager'], ['lead', 'lead']], 'older apps: admins as managers');
});
