/**
 * The BrickLink wanted-list reader (src/wanted/wantedParser.ts) keeps what it can use and counts the rest:
 * parts, figures and sets with their color, quantity, condition and price limit; foreign kinds, items
 * without number and an unclosed tail are reported instead of breaking the import. Without a server.
 *
 * Counter-checks (19.12.2026, each alone):
 *   A  color 0 kept as a color → red “a list with every kind of item …” (blColor 0 instead of null)
 *   B  &amp; decoded first → red “a list with every kind of item …” ('A<B' instead of 'A&lt;B')
 *   C  MAXPRICE -1 kept → red “a list with every kind of item …”
 *   D  items without ITEMTYPE dropped silently → red “a list with every kind of item …” ((ohne) missing)
 *   F  MAXPRICE read with parseFloat → red “a price limit with thousands …” (1 instead of 1299)
 *   E  (20.12.2026) numeric entities not decoded → red “numeric entities and CDATA …” ('&#228;'
 *      instead of 'ä'); CDATA decoded like text → red the same test ('a&b' instead of 'a&amp;b')
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { readWantedList } = _req('src/wanted/wantedParser.js');

const XML = `<INVENTORY>
<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>3001</ITEMID><COLOR>11</COLOR><MINQTY>4</MINQTY><CONDITION>u</CONDITION><MAXPRICE>0.25</MAXPRICE></ITEM>
<ITEM><ITEMTYPE>M</ITEMTYPE><ITEMID>sw0001a</ITEMID><COLOR>0</COLOR><MINQTY>0</MINQTY><CONDITION>X</CONDITION><MAXPRICE>-1</MAXPRICE></ITEM>
<item><itemtype>s</itemtype><itemid> 75192-1 </itemid></item>
<ITEM><ITEMTYPE>B</ITEMTYPE><ITEMID>book1</ITEMID></ITEM>
<ITEM><ITEMID>ohne-art</ITEMID></ITEM>
<ITEM><ITEMTYPE>P</ITEMTYPE></ITEM>
<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>A&amp;lt;B</ITEMID><COLOR>abc</COLOR><MINQTY>zz</MINQTY><CONDITION>N</CONDITION></ITEM>
<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>&quot;q&apos;&gt;</ITEMID><COLOR>5</ITEM>
<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>offen
</INVENTORY>`;

/** @type {{ blColor: number | null, quantity: number, condition: string | null, maxPrice: number | null }} */
const plain = { blColor: null, quantity: 1, condition: null, maxPrice: null };

test('a list with every kind of item, broken ones counted', () => {
  assert.deepEqual(readWantedList(XML), {
    items: [
      { kind: 'part', blId: '3001', blColor: 11, quantity: 4, condition: 'U', maxPrice: 0.25 },
      { kind: 'fig', blId: 'sw0001a', ...plain },
      { kind: 'set', blId: '75192-1', ...plain },
      { kind: 'part', blId: 'A&lt;B', ...plain, condition: 'N' },
      { kind: 'part', blId: '"q\'>', ...plain },
    ],
    foreignTypes: { B: 1, '(ohne)': 1 },
    withoutNumber: 1,
  });
});

test('a price limit with thousands is read whole, an unreadable one is none', () => {
  const limit = (/** @type {string} */ raw) =>
    readWantedList(`<ITEM><ITEMTYPE>S</ITEMTYPE><ITEMID>75192-1</ITEMID><MAXPRICE>${raw}</MAXPRICE></ITEM>`).items[0]
      .maxPrice;
  assert.equal(limit('1,299.00'), 1299);
  assert.equal(limit("1'299.50"), 1299.5);
  assert.equal(limit('1.299'), 1.299, 'the decimal sign of the format is the point');
  assert.equal(limit('viel'), null);
});

test('no items at all: an empty result, not an error', () => {
  assert.deepEqual(readWantedList(''), { items: [], foreignTypes: {}, withoutNumber: 0 });
  assert.deepEqual(readWantedList('<INVENTORY><ITEM>'), { items: [], foreignTypes: {}, withoutNumber: 0 });
});

test('numeric entities and CDATA are read as XML means them', () => {
  const xml = `<INVENTORY>
<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>K&#228;se&#xE4;&#X1F600;</ITEMID></ITEM>
<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID><![CDATA[a&amp;b<c>]]>-&amp;<![CDATA[ ]]></ITEMID></ITEM>
<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>&#0;&#xD800;&#x110000;&nbsp;&constructor;</ITEMID></ITEM>
<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>x<![CDATA[offen</ITEMID></ITEM>
</INVENTORY>`;
  assert.deepEqual(
    readWantedList(xml).items.map((/** @type {{ blId: string }} */ i) => i.blId),
    ['Käseä😀', 'a&amp;b<c>-&', '&#0;&#xD800;&#x110000;&nbsp;&constructor;', 'x<![CDATA[offen'],
  );
});
