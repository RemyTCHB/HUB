// MGMT tasks assigned to people who aren't managers (owner 2026-12-17). A MGMT task lives in 'tasks'; everyone it's
// assigned to (its owner, or a subtask's owner) is in its 'members', so their page reads it through that and shows it in
// Personal and in their own department under Team, labelled "From Management". It is the same task, not a copy: what
// they change there is saved on the MGMT task. Someone who only has a subtask sees only their own subtasks, under the
// task's title; the task's owner sees the whole task. The page keeps an identical copy (app/app.dc.html, between the
// MGMT-VIEW markers); tests/mgmtview.test.js checks that the two match.
// MGMT-VIEW-START
/** A MGMT task as a non-manager's page holds it (read through 'members'): scope 'assigned' and no personal list. */
const fromMgmt = t => !!t && t.scope === 'assigned' && !t.list;
/** The subtasks a non-manager sees on a MGMT task: all of them when the task is theirs, else only their own.
 *  mine(name) says whether a name is the person viewing. */
const mgmtSubsFor = (t, mine) => (fromMgmt(t) && !mine(t.owner) ? (t.subs || []).filter(s => mine(s.owner)) : (t.subs || []));
// MGMT-VIEW-END

module.exports = { fromMgmt, mgmtSubsFor };
