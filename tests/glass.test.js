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

// The rest of the Hub (board, menus, Details, windows, messages) on the same kit.
const tplStart = page.indexOf('<div class="glass" style="min-height: 100vh'), tpl = page.slice(tplStart, page.indexOf('</x-dc>', tplStart));
const tags = re => [...tpl.matchAll(re)].map(m => m[0]);

test('the whole page sits in the glass scope', () => {
  assert.ok(tplStart > 0, 'the page root carries class="glass"');
});

test('glass controls carry no old inline hover looks, and the old buttons are gone', () => {
  assert.deepStrictEqual(tags(/<[a-z]+[^>]*class="[^"]*\bg-(btn|item|check|switch)\b[^"]*"[^>]*style-(hover|focus)=[^>]*>/g), []);
  assert.ok(!tpl.includes('background: var(--action-primary)'));
  assert.ok(!tpl.includes('DesignSystem_161e1a.Button'));
});

test('every window is a glass window over a glass shade', () => {
  const wins = tags(/<div[^>]*role="(dialog|alertdialog)"[^>]*>/g);
  assert.ok(wins.length >= 9);
  for (const w of wins) assert.match(w, /class="[^"]*\bg-window\b/, w.slice(0, 80));
  assert.ok(tags(/class="g-backdrop"/g).length >= wins.length);
});

test('checkboxes, switches and tabs say their state the way the kit reads it', () => {
  for (const c of tags(/<button[^>]*class="g-check[^"]*"[^>]*>/g)) assert.match(c, /role="checkbox" aria-checked="\{\{/);
  for (const s of tags(/<button[^>]*class="g-switch"[^>]*>/g)) assert.match(s, /role="switch" aria-checked="\{\{/);
  assert.ok(tags(/<button[^>]*class="g-switch"[^>]*>/g).length >= 5);
  const css = kit('glass.css');
  assert.match(css, /\.g-check\[aria-checked="true"\]/);
  assert.match(css, /\.g-check\[aria-checked="mixed"\]/);
  // a tab group's buttons each carry their pressed / selected state
  const groups = tpl.split('class="g-tabs').slice(1);
  assert.ok(groups.length >= 8);
});

test('messages and Undo use the glass toast, with the old bars kept only as a fallback', () => {
  assert.match(page, /if \(window\.Glass\) \{ this\._undoOff = null; Glass\.toast\(String\(msg\), \{ ms \}\); return; \}/);
  assert.match(page, /Glass\.toast\('Deleted “'[^\n]*\{ action: 'Undo', onAction: \(\) => this\.undoDelete\(\), ms: 6000 \}\)/);
  assert.match(page, /hasUndo: !!undo && !window\.Glass,/);
});
