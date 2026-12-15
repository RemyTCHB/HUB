// Who may delete a task or remove a subtask, and with which password (owner's rules, 2026-11-02). The page asks
// for the password; POST /api/hub/delete checks it here, so the passwords never reach the page or the repository.
//   - Remy: a confirm, no password.
//   - People with their own delete password (Brandy): that password, for tasks and subtasks.
//   - Tasks in your own personal list: you delete them yourself in the page, as before (no password).
//   - Other tasks: Team Leaders who see the task's department, and other managers, with that department's
//     Team Leader password.
//   - Subtasks: anyone who can work on the task, with the task's department subtask password.
//   - MGMT tasks and their subtasks (no department): managers only (a confirm).
//   - Admins: as managers everywhere but MGMT (which they can't see), and not other managers' or admins' lists.
//   - DISPO DAILY tasks (owner 2026-12-15): anyone whose Sees has DISPO (Dept View or not) deletes them with a confirm.
//     TC DAILY tasks (owner 2026-12-15) the same, for anyone whose Sees has TC.
// Passwords come from the HUB_DELETE_PASSWORDS setting (Vercel), JSON:
//   { "leads": { "TC": "…", … }, "subtasks": { "TC": "…", … }, "people": { "brandy@totalchb.com": "…" } }
const crypto = require('crypto');

const ADMIN = 'systems@totalchb.com';

/** What deleting needs: { need: 'confirm' | 'person' | 'lead' | 'sub', dept } or { refuse: '<why>' }.
 *  ctx: { me, kind: 'task' | 'sub', list (the list owner's key; '' for MGMT), task, people, managers, keyOfName,
 *  hasOwnPassword } */
function deleteRule({ me, kind, list, task, people, managers, admins = [], keyOfName, hasOwnPassword }) {
  const isMgr = k => managers.includes(k), isAdm = k => !isMgr(k) && admins.includes(k), isB = k => isMgr(k) || isAdm(k);
  const rec = k => people[k] || {}, mine = rec(me), mgmt = !list;
  const isM = k => mgmt ? isMgr(k) : isB(k);   // who counts as a manager here: admins too, except on MGMT
  const deptOf = k => isB(k) ? '' : rec(k).dept || '';
  const seesDept = d => !!d && mine.deptView === true && (mine.sees || []).includes(d);
  const onTask = (task.members || []).some(m => m === 'tchb:' + me || m === 'kpi:' + me);
  const dept = mgmt ? '' : deptOf(list);
  const full = mgmt ? isMgr(me) : list === me || (isMgr(me) && !isMgr(list)) || (isAdm(me) && !isB(list)) || seesDept(dept);
  // DISPO DAILY (owner 2026-12-15): everyone whose Sees has DISPO, with or without Dept View; TC DAILY the same for TC.
  const ddDept = { 'DISPO DAILY': 'DISPO', 'TC DAILY': 'TC' }[task.source];
  const sees = mine.sees || [], ddSee = !mgmt && !!ddDept && (isB(me) || sees.includes(ddDept) || (!sees.length && mine.dept === ddDept));
  if (!full && !onTask && !ddSee) return { refuse: 'You can\'t see this task.' };
  if (me === ADMIN) return { need: 'confirm' };
  if (kind === 'task') {
    if (!mgmt && list === me) return { need: 'confirm' };
    if (ddSee) return { need: 'confirm' };
    if (hasOwnPassword) return full ? { need: 'person' } : { refuse: 'Only Team Leaders can delete tasks.' };
    if (mgmt) return isM(me) ? { need: 'confirm' } : { refuse: 'Only managers can delete MGMT tasks.' };
    if (isM(me)) return dept ? { need: 'lead', dept } : { refuse: 'Only Remy or Brandy can delete this task.' };
    if (mine.role === 'lead' && seesDept(dept)) return { need: 'lead', dept };
    return { refuse: 'Only Team Leaders can delete tasks.' };
  }
  // A subtask. Someone who only shares the task can remove its subtasks only when the whole task is theirs.
  if (!full && keyOfName(task.owner) !== me) return { refuse: 'Only the task\'s owner can remove its subtasks.' };
  if (hasOwnPassword) return { need: 'person' };
  if (mgmt) return isM(me) ? { need: 'confirm' } : { refuse: 'Only managers can remove subtasks from MGMT tasks.' };
  if (dept) return { need: 'sub', dept };
  return isM(me) ? { need: 'confirm' } : { refuse: 'Only managers can remove subtasks here.' };
}

const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

/** 'ok', 'wrong', or 'unset' (no password is set up for this). */
function passwordCheck(rule, me, given, conf) {
  if (rule.need === 'confirm') return 'ok';
  const want = rule.need === 'person' ? (conf.people || {})[me] : rule.need === 'lead' ? (conf.leads || {})[rule.dept] : (conf.subtasks || {})[rule.dept];
  if (!want) return 'unset';
  return given && same(given, want) ? 'ok' : 'wrong';
}

/** The passwords the in-app Help shows a person (owner, 2026-11-03): managers every department's plus anyone's own
 *  (Brandy's); a Team Leader the departments they lead (Team view on); members none.
 *  Returns { rows: [{ dept, lead, sub }], own: [{ name, pw }] }. */
const DEPTS = ['TC', 'DISPO', 'ACQ', 'OPS', 'FUS'];
function passwordsFor({ me, people, managers, admins = [], conf }) {
  const mine = people[me] || {}, isM = managers.includes(me) || admins.includes(me);
  const depts = isM ? [...new Set([...DEPTS, ...Object.keys(conf.leads || {}), ...Object.keys(conf.subtasks || {})])]
    : mine.role === 'lead' && mine.deptView === true ? DEPTS.filter(d => (mine.sees || []).includes(d)) : [];
  const rows = depts.map(dept => ({ dept, lead: (conf.leads || {})[dept] || '', sub: (conf.subtasks || {})[dept] || '' })).filter(r => r.lead || r.sub);
  const own = isM ? Object.entries(conf.people || {}).map(([k, pw]) => ({ name: (people[k] && people[k].name) || k, pw })) : [];
  return { rows, own };
}

function readPasswords(raw) {
  try { const c = JSON.parse(raw || '{}'); return c && typeof c === 'object' ? c : {}; } catch (e) { return {}; }
}

module.exports = { ADMIN, deleteRule, passwordCheck, readPasswords, passwordsFor };
