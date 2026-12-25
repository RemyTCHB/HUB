// Changing a person's name and sign-in email everywhere in the hub (owner 2026-12-13: "Will Robbinson is now Nate
// Baker, will@ is now nate@"). Tasks keep their owners as names and their members as '<company>:<email>', so both are
// rewritten. Pure functions (no Firebase), tested in tests/people.test.js; api/_lib/hubops/rename-person.js applies them.

/** A task with every owner called one of `oldNames` renamed to `newName`, and `from` swapped for `to` in its members.
 *  Notes, activity and "edited by" keep the old name: they record who did what at the time. null = nothing to change. */
function renameInTask(t, oldNames, newName, from, to) {
  const was = new Set(oldNames.map(n => String(n || '').trim()).filter(Boolean));
  const swap = n => (was.has(String(n || '').trim()) ? newName : n);
  let changed = false;
  const out = { ...t };
  if (t.owner && swap(t.owner) !== t.owner) { out.owner = newName; changed = true; }
  if (Array.isArray(t.subs)) out.subs = t.subs.map(s => { if (s.owner && swap(s.owner) !== s.owner) { changed = true; return { ...s, owner: newName }; } return s; });
  if (Array.isArray(t.members)) {
    const m = [...new Set(t.members.map(x => x.replace(/^([a-z]+):(.*)$/, (all, co, e) => (e === from ? `${co}:${to}` : all))))].sort();
    if (m.join() !== [...t.members].sort().join()) { out.members = m; changed = true; }
  }
  return changed ? out : null;
}

/** Checks before a change. Returns an error message, or ''. */
function badChange({ from, to, name, people }) {
  const email = /^[^@\s]+@(totalchb|kpidriver)\.com$/;
  if (!email.test(from || '')) return 'Pick the person to change.';
  if (!people[from]) return `${from} isn't in Team Members.`;
  if (!email.test(to || '')) return 'The new email must be an @totalchb.com or @kpidriver.com address.';
  if (to !== from && people[to]) return `${to} is already in Team Members.`;
  if (!String(name || '').trim()) return 'Type their full name.';
  if (to === from && String(name).trim() === String(people[from].name || '').trim()) return 'Nothing to change.';
  return '';
}

/** Checks before moving everything of one person's to another (Team Members → Move Tasks). Returns an error, or ''.
 *  locked: the lists the connected apps write into (DISPO OPS, Title Agent, GHL, the dailies); moving one of those would
 *  leave the app writing into the old list, so it's refused. */
function badMove({ from, to, people, locked = [] }) {
  if (!from || !people[from]) return 'Pick the person whose tasks move.';
  if (!to || !people[to]) return 'Pick who gets the tasks.';
  if (from === to) return 'Pick someone else to get the tasks.';
  if (locked.includes(from)) return `${people[from].name || from}'s list is where a connected app puts its tasks. Change that app's list in Vercel first.`;
  return '';
}

/** What moving one person's tasks to another writes. docs: [{ path, id, data }] for every task (tasks/… and
 *  personal/…/items/…). Every task and subtask they own, open or finished, gets the new owner (renameInTask); their own
 *  list moves into the new person's list, keeping each task's id unless it's taken there. Notes and activity keep the
 *  old name (history). Returns { sets: [{ path, data }], deletes: [path], moved: { oldPath: newPath }, changed }. */
function planMove(docs, { from, to, oldNames, toName }) {
  const mine = `personal/${from}/items/`, dest = `personal/${to}/items/`;
  const taken = new Set(docs.filter(d => d.path.startsWith(dest)).map(d => d.id));
  const sets = [], deletes = [], moved = {};
  let changed = 0;
  for (const d of docs) {
    const n = renameInTask(d.data, oldNames, toName, from, to), data = n || d.data;
    if (n) changed++;
    if (d.path.startsWith(mine)) {
      let id = d.id; while (taken.has(id)) id = id + '-m';
      taken.add(id);
      const path = dest + id;
      sets.push({ path, data: id === d.id ? data : { ...data, id } }); deletes.push(d.path); moved[d.path] = path;
    } else if (n) sets.push({ path: d.path, data: n });
  }
  return { sets, deletes, moved, changed };
}

module.exports = { renameInTask, badChange, badMove, planMove };
