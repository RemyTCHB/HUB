// The glass controls (docs/GLASS-UI.md): the page carries docs/app-kit/glass.css and glass.js exactly, so the other apps
// can copy the same files, and Team Members uses them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'app/app.dc.html'), 'utf8');
const kit = f => fs.readFileSync(path.join(root, 'docs/app-kit', f), 'utf8').replace(/\n+$/, '');
const inner = tag => { const a = page.indexOf(`<${tag} data-kit="`); assert.ok(a >= 0, tag + ' block missing'); const s = page.indexOf('>', a) + 2, e = page.indexOf(`\n</${tag}>`, s); return page.slice(s, e); };

test('the page carries glass.css and glass.js exactly as in docs/app-kit', () => {
  assert.strictEqual(inner('style'), kit('glass.css'));
  assert.strictEqual(inner('script'), kit('glass.js'));
});

test('glass.css loads after the tokens and the app styles, glass.js once', () => {
  const css = page.indexOf('<style data-kit="glass.css">');
  assert.ok(css > page.lastIndexOf('@keyframes hubPing'), 'after the app styles');
  assert.ok(css > page.indexOf('color tokens'), 'after the tokens');
  assert.strictEqual(page.split('data-kit="glass.js"').length, 2);
});

test('the kit stays safe to inline: no template braces, no script end, no network calls', () => {
  for (const f of ['glass.css', 'glass.js']) assert.ok(!kit(f).includes('{{'), f);
  // the page builder renames a plain viewBox (the tick and chevron would be cut off): the kit spells it view%42ox
  for (const f of ['glass.css', 'glass.js']) assert.ok(!kit(f).includes('viewBox'), f);
  assert.ok(!/<\/script/i.test(kit('glass.js')));
  assert.ok(!/fetch\(|XMLHttpRequest|import\(|eval\(|new Function/.test(kit('glass.js')));
});

test('the theme sets data-theme and data-company for the glass shades', () => {
  assert.match(page, /el\.setAttribute\('data-theme', mode\); el\.setAttribute\('data-company', company\);/);
});

test('Team Members uses the glass controls', () => {
  const a = page.indexOf('aria-label="Team Members"'), e = page.indexOf('<sc-if value="{{ hasToast }}"', a), tm = page.slice(a, e);
  assert.match(tm, /class="glass g-window"/);
  assert.match(tm, /savePeople \}\}" class="g-btn g-primary"/);
  assert.match(tm, /addPerson \}\}" class="g-btn g-primary"/);
  assert.match(tm, /role="switch" aria-checked="\{\{ pr\.deptView \}\}"[^>]*class="g-switch"/);
  assert.match(tm, /aria-label="Remove" class="g-btn g-icon g-sm g-danger"/);
  assert.match(tm, /role="listbox" class="g-pop"/);
  assert.match(tm, /role="option" aria-selected="\{\{ o\.selected \}\}" class="g-item"/);
  // one red button per area: Add in Add A Person, Save Changes in the footer
  assert.strictEqual(tm.split('g-primary').length - 1, 2);
  // the old inline looks are gone from the controls that changed
  assert.ok(!/class="g-btn[^"]*"[^>]*style-hover=/.test(tm));
  assert.ok(!tm.includes('background: var(--action-primary)'));
});
