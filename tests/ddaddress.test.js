// DISPO DAILY address groups (owner 2026-12-15): display only, worked out from titles; real examples from the team.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const A = require('../api/_lib/ddaddress');
const T = (addr, task = 'Do the thing') => ({ title: addr ? `${addr} - ${task}` : task });
const heads = gs => gs.map(g => [g.heading, g.items.length, g.flag]);

test('split: the address is the text before the first " - "', () => {
  assert.deepStrictEqual(A.ddSplit('123 Main St - Get a price reduction'), { address: '123 Main St', task: 'Get a price reduction' });
  assert.deepStrictEqual(A.ddSplit('446 NW 5th Avenue, Homestead, FL – Call the tenant - again'), { address: '446 NW 5th Avenue, Homestead, FL', task: 'Call the tenant - again' });
  assert.deepStrictEqual(A.ddSplit('Call every realtor with no traction for feedback'), { address: '', task: 'Call every realtor with no traction for feedback' });
  assert.deepStrictEqual(A.ddSplit('Re-list the duplex'), { address: '', task: 'Re-list the duplex' });
});

test('parse: abbreviations and directions unified; city kept apart; state and ZIP dropped', () => {
  const a = A.ddParse('446 Northwest 5th Avenue, Homestead, FL'), b = A.ddParse('446 NW 5th Avenue, Homestead, FL');
  assert.deepStrictEqual([a.number, a.core, a.dir, a.suffix, a.city], ['446', ['5th'], 'nw', 'ave', 'homestead']);
  assert.deepStrictEqual([b.number, b.core, b.dir, b.suffix, b.city], ['446', ['5th'], 'nw', 'ave', 'homestead']);
  assert.strictEqual(A.ddParse('53 Holstein Wy, Fletcher, NC').suffix, 'way');
  assert.deepStrictEqual(A.ddParse('189 E Clark St, Ilion, NY').core, ['clark']);
  assert.deepStrictEqual(A.ddParse('Clark, Ilion, NY').core, ['clark']);
  assert.deepStrictEqual([A.ddParse('446').number, A.ddParse('446').core], ['446', []]);
  const nc = A.ddParse('123 Main Street Springfield IL 62701');   // no commas: the city follows the street type
  assert.deepStrictEqual([nc.number, nc.core, nc.suffix, nc.city], ['123', ['main'], 'st', 'springfield']);
});

test('real examples: every spelling of a property lands in one group', () => {
  const gs = A.ddGroup([T('446'), T('446 Northwest 5th Avenue, Homestead, FL'), T('446 NW 5th Avenue, Homestead, FL'),
    T('Holstein'), T('53 Holstein Wy, Fletcher, NC'), T('Clark, Ilion, NY'), T('189 E Clark St, Ilion, NY'), T('799 Bullington Ave')]);
  assert.deepStrictEqual(heads(gs), [['446 Northwest 5th Avenue, Homestead, FL', 3, ''], ['53 Holstein Wy, Fletcher, NC', 2, ''],
    ['189 E Clark St, Ilion, NY', 2, ''], ['799 Bullington Ave', 1, '']]);
});

test('a partial form written before the full one, in any order', () => {
  assert.deepStrictEqual(heads(A.ddGroup([T('Holstein'), T('446'), T('446 NW 5th Avenue, Homestead, FL'), T('53 Holstein Wy, Fletcher, NC')])),
    [['446 NW 5th Avenue, Homestead, FL', 2, ''], ['53 Holstein Wy, Fletcher, NC', 2, '']]);
});

test('the mock-up: 123 / 123 Main St / 123 Main Street, Springfield, IL are one property; no address goes to General, last', () => {
  const gs = A.ddGroup([T('123 Main St'), T('123'), T('45 Oak Ave'), T('123 Main Street, Springfield, IL'), T('', 'Call every realtor')]);
  assert.deepStrictEqual(heads(gs), [['123 Main Street, Springfield, IL', 3, ''], ['45 Oak Ave', 1, ''], ['General', 1, '']]);
});

test('no commas: "123 Main Street Springfield IL 62701" joins 123 Main St', () => {
  assert.deepStrictEqual(heads(A.ddGroup([T('123 Main St'), T('123 Main Street Springfield IL 62701')])), [['123 Main Street Springfield IL 62701', 2, '']]);
});

test('two towns stay apart; one town given still joins', () => {
  assert.strictEqual(A.ddGroup([T('100 Main St, Springfield, IL'), T('100 Main St, Shelbyville, IL')]).length, 2);
  assert.strictEqual(A.ddGroup([T('100 Main St, Springfield, IL'), T('100 Main St')]).length, 1);
});

test('small spelling differences join (0.85); short names must match exactly; another number is another house', () => {
  assert.deepStrictEqual(heads(A.ddGroup([T('799 Bullington Ave'), T('799 Bulington Avenue')])), [['799 Bulington Avenue', 2, '']]);
  assert.strictEqual(A.ddGroup([T('45 Oak Ave'), T('45 Oaks Ave')]).length, 2);
  assert.strictEqual(A.ddGroup([T('12 Elm St'), T('13 Elm St')]).length, 2);
});

test('ambiguous: never guessed; its own group, flagged with the candidates', () => {
  const gs = A.ddGroup([T('446 NW 5th Avenue, Homestead, FL'), T('446 Elm St'), T('446')]);
  assert.deepStrictEqual(heads(gs), [['446 NW 5th Avenue, Homestead, FL', 1, ''], ['446 Elm St', 1, ''], ['446', 1, 'ambiguous']]);
  assert.deepStrictEqual(gs[2].candidates, ['446 NW 5th Avenue, Homestead, FL', '446 Elm St']);
  assert.strictEqual(A.ddGroup([T('10 Clark St'), T('22 Clark St'), T('Clark')])[2].flag, 'ambiguous');
});

test('a different direction or street type is another street', () => {
  assert.strictEqual(A.ddGroup([T('100 N Main St'), T('100 S Main St')]).length, 2);
  assert.strictEqual(A.ddGroup([T('100 Main St'), T('100 Main Ave')]).length, 2);
  assert.strictEqual(A.ddGroup([T('100 Main St'), T('100 Main')]).length, 1);
});

test('text that is not an address goes to General, unless it matches a street on the list', () => {
  assert.deepStrictEqual(heads(A.ddGroup([T('Follow up', 'buyer'), T('Holstein')])), [['General', 2, '']]);
  assert.deepStrictEqual(heads(A.ddGroup([T('Follow up', 'buyer'), T('Holstein'), T('53 Holstein Wy, Fletcher, NC')])),
    [['53 Holstein Wy, Fletcher, NC', 2, ''], ['General', 1, '']]);
  assert.deepStrictEqual(heads(A.ddGroup([T('Clark, Ilion, NY')])), [['Clark, Ilion, NY', 1, '']]);   // a town and state: an address
});

test('done items lend their full address but are not shown', () => {
  const gs = A.ddGroup([T('446', 'Collect keys')], [T('446 NW 5th Avenue, Homestead, FL', 'Old done item')]);
  assert.deepStrictEqual(heads(gs), [['446 NW 5th Avenue, Homestead, FL', 1, '']]);
  assert.strictEqual(gs[0].items[0].title, '446 - Collect keys');
  assert.deepStrictEqual(gs[0].addresses.sort(), ['446', '446 NW 5th Avenue, Homestead, FL']);
});

test('titles are never changed', () => {
  const items = [T('123'), T('123 Main St')], before = JSON.stringify(items);
  A.ddGroup(items); assert.strictEqual(JSON.stringify(items), before);
});

test('address search: words typed, abbreviations unified', () => {
  const g = ['446 Northwest 5th Avenue, Homestead, FL', '446'];
  for (const q of ['446', 'nw 5th', 'northwest', '5th ave', 'homest', '']) assert.strictEqual(A.ddAddressHit(q, g), true, q);
  for (const q of ['447', 'holstein', 'sw 5th']) assert.strictEqual(A.ddAddressHit(q, g), false, q);
  assert.strictEqual(A.ddAddressHit('holstein way', ['53 Holstein Wy, Fletcher, NC']), true);
});

test('the page keeps an identical copy of the matcher', () => {
  const cut = s => s.slice(s.indexOf('// DD-ADDRESS-START'), s.indexOf('// DD-ADDRESS-END'));
  const lib = cut(fs.readFileSync(path.join(__dirname, '../api/_lib/ddaddress.js'), 'utf8'));
  const page = cut(fs.readFileSync(path.join(__dirname, '../app/app.dc.html'), 'utf8'));
  assert.ok(lib.length > 1000);
  assert.strictEqual(page, lib);
});
