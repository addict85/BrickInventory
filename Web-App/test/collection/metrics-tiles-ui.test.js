/**
 * The metrics above the collection on the real bundle in jsdom: singular and plural with their
 * explanation below the bar, tiles without a count stay away, and the zero parts tile leads to the
 * missing Rebrickable key.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  metric() writes only the number (label stays „Sets“) → red: “a set …” („Set“ ≠ „Sets“)
 *   B  #bstat-hinweis not filled → red: “a set …” (explanation missing below the bar)
 *   C  metrics.js without the `hidden` line for the instructions tile → red: “without instructions …”
 *   D  hideWhenZero('bstat-minifigs', …) removed → red: “without instructions or minifigures …”
 *   E  (01.12.2026) the sets metric back to the number of copies → red: “several sets …”
 *      (4 instead of 3, no „4 Exemplare“ below)
 *   F  (17.12.2026) metrics.js without the keyMissing button → red: “no parts and no Rebrickable key …”
 *   G  (17.12.2026) the copies again only when they differ from the sets → red: “a set without a parts
 *      list …” (empty instead of „1 Exemplar“)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, SIGNED_IN, waitFor } = require('../helpers/ui');

/** @param {Element | null | undefined} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
/** @param {Document} d */
const labels = d =>
  ['bstat-sets', 'bstat-parts', 'bstat-minifigs', 'bstat-instr'].map(id =>
    text(d.getElementById(id)?.parentElement?.querySelector('.bstat-l')),
  );
/** @param {Record<string, number>} s */
const stats = s => ({
  '/v2/stats': {
    success: true,
    stats: { ...SIGNED_IN['/v2/stats'].stats, ...s },
  },
});

test('a set without a parts list: singular, explanation below the bar', async () => {
  const { w, d } = await openUi(
    stats({ total_sets: 1, total_quantity: 1, total_parts: 0, total_minifigs: 1, total_instructions: 1 }),
  );
  try {
    await waitFor(() => text(d.getElementById('bstat-sets')) === '1');
    assert.deepEqual(labels(d), ['Set', 'Teile', 'Minifigur', 'Anleitung']);
    assert.equal(text(d.getElementById('bstat-sets-sub')), '1 Exemplar', 'copies show even when equal');
    assert.equal(text(d.getElementById('bstat-hint')), 'Teileliste für das Set fehlt noch');
    assert.equal(d.querySelector('.bstat-erklaert'), null, 'the metric itself is no longer rebuilt');
    assert.equal(d.getElementById('bstat-instr').closest('.bstat').hidden, false, 'one instruction: the tile shows');
    assert.equal(d.getElementById('bstat-minifigs').closest('.bstat').hidden, false, 'one minifigure: the tile shows');
  } finally {
    w.close();
  }
});

test('without instructions or minifigures both tiles stay away', async () => {
  const { w, d } = await openUi(stats({ total_sets: 2, total_quantity: 2, total_instructions: 0, total_minifigs: 0 }));
  try {
    await waitFor(() => text(d.getElementById('bstat-sets')) === '2');
    assert.equal(d.getElementById('bstat-instr').closest('.bstat').hidden, true);
    assert.equal(d.getElementById('bstat-minifigs').closest('.bstat').hidden, true);
  } finally {
    w.close();
  }
});

test('no parts and no Rebrickable key: the zero tile leads to entering it', async () => {
  const { w, d } = await openUi({
    ...stats({ total_sets: 2, total_quantity: 2, total_parts: 0 }),
    '/v2/settings/raw': { success: true, settings: { currency: 'EUR', language: 'de', rebrickable_api_key: '' } },
  });
  try {
    await waitFor(() => text(d.getElementById('bstat-sets')) === '2');
    const button = d.querySelector('#bstat-parts-sub button[data-click="openRbHint"]');
    assert.ok(button, text(d.getElementById('bstat-parts-sub')));
    assert.match(text(d.getElementById('bstat-parts-sub')), /^Teilelisten für 2 Sets fehlen noch Schlüssel eintragen$/);
  } finally {
    w.close();
  }
});

test('several sets with parts: plural, no explanation', async () => {
  const { w, d } = await openUi(
    stats({ total_sets: 3, total_quantity: 4, total_parts: 120, set_parts: 120, total_minifigs: 2 }),
  );
  try {
    assert.ok(await waitFor(() => text(d.getElementById('bstat-sets')) === '3'), 'Sets count distinct numbers');
    assert.deepEqual(labels(d), ['Sets', 'Teile', 'Minifiguren', 'Anleitungen']);
    assert.equal(text(d.getElementById('bstat-sets-sub')), '4 Exemplare');
    assert.equal(text(d.getElementById('bstat-hint')), '');
  } finally {
    w.close();
  }
});
