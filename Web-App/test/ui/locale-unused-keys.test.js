/**
 * The dead-key rule of scripts/checks/check-locale-texts.js (in `npm run lint`) on planted code: a key no source
 * names is reported, a plural `_one` counts through its base, a key under a dynamic prefix counts, and a
 * prefix the code no longer builds is reported too; the real dictionaries have no dead key.
 *
 * Counter-checks (seen 15.12.2026, each on its own):
 *   A  the whole-word test replaced by `code.includes(k)` → red: “a key named only as part of a longer one
 *      is dead” (share.more inside share.more_items)
 *   B  the `_one` branch removed → red: “a plural counts through its base”
 *   C  the stale-prefix list removed → red: “a prefix the code no longer builds is reported”
 *   D  'nav.gallery': 'Sammlung' added back to de.js → red: “the dictionaries have no dead key”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { unusedKeys } = require('../../scripts/checks/check-locale-texts');

test('a key named only as part of a longer one is dead', () => {
  assert.deepEqual(unusedKeys(['share.more', 'share.more_items'], "tText('share.more_items')", []), [
    'share.more is used nowhere',
  ]);
});

test('a plural counts through its base', () => {
  assert.deepEqual(unusedKeys(['common.n_sets', 'common.n_sets_one'], "tPlural('common.n_sets', n)", []), []);
});

test('a key under a dynamic prefix counts; a prefix the code no longer builds is reported', () => {
  const code = 'tText(`instr.badge_${kind}`)';
  assert.deepEqual(unusedKeys(['instr.badge_local'], code, ['instr.badge_']), []);
  assert.deepEqual(unusedKeys(['instr.badge_local'], code, ['instr.badge_', 'gone.']), [
    'dynamic prefix gone. is built nowhere',
  ]);
});

test('the dictionaries have no dead key', () => {
  const r = spawnSync(
    process.execPath,
    [path.join(__dirname, '..', '..', 'scripts', 'checks', 'check-locale-texts.js')],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(r.status, 0, r.stderr);
});
