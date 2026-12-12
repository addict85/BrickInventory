/**
 * The ZIP export (zipCsvs in src/management/dataExport.ts) produces an archive that unpacks, with
 * every file and the byte order mark Excel needs; and the dependency tree stays free of the old
 * glob and minimatch that archiver once pulled in.
 *
 * Counter-checks (08.12.2026):
 *   A  in zipCsvs() the '\uFEFF' before the content removed → red: “the data export produces an
 *      unpackable ZIP” (The BOM is missing)
 *   B  in zipCsvs() `await archive.finalize()` removed → red: the same test (the archive never ends;
 *      node:test reports the promise still pending)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { PassThrough } = require('node:stream');

const { zipCsvs } = require('../helpers/sources').buildAndRequire()('src/management/dataExport.js');

/** The bytes zipCsvs writes. */
async function zipIt(files) {
  const parts = [];
  const out = new PassThrough();
  out.on('data', c => parts.push(c));
  const ended = new Promise(done => out.on('end', done));
  let failure = null;
  await zipCsvs(files, out, e => {
    failure = e;
  });
  await ended;
  if (failure) throw failure;
  return Buffer.concat(parts);
}

test('the data export produces an unpackable ZIP', async () => {
  const b = await zipIt({
    'sets.csv': 'set_number;name\n10294-1;Titanic\n',
    'teile.csv': 'part;color\n3001;Rot\n',
    'minifiguren.csv': 'fig;name\nsw0001;Luke\n',
  });

  assert.equal(b.slice(0, 4).toString('hex'), '504b0304', 'no ZIP header (PK)');
  assert.ok(b.length > 200, `nur ${b.length} Bytes`);

  // The names are in the central directory at the end — if it is missing, the
  // archive is empty for every unpacker.
  const text = b.toString('latin1');
  for (const name of ['sets.csv', 'teile.csv', 'minifiguren.csv']) {
    assert.ok(text.includes(name), `${name} is missing in the archive`);
  }

  // And really unpack — not just look inside.
  const os = require('node:os'),
    fs = require('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-'));
  try {
    const zip = path.join(dir, 'e.zip');
    fs.writeFileSync(zip, b);
    require('node:child_process').execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);
    const content = fs.readFileSync(path.join(dir, 'sets.csv'));
    assert.equal(
      content.slice(0, 3).toString('hex'),
      'efbbbf',
      'The BOM is missing — Excel then reads the umlauts wrongly',
    );
    assert.ok(content.toString('utf8').includes('Titanic'), 'The content did not arrive');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('no outdated glob in the dependency tree anymore', () => {
  // The trigger. If glob 10 comes back via another library, that should
  // stand out — nobody reliably reads the warning in the install log.
  const lock = require(path.join(__dirname, '..', '..', 'package-lock.json'));
  const previous = Object.entries(lock.packages || {})
    .filter(([p, v]) => p.endsWith('node_modules/glob') && parseInt(v.version, 10) < 11)
    .map(([p, v]) => `${p}@${v.version}`);
  assert.deepEqual(
    previous,
    [],
    'A glob below version 11 is back. It counts as no longer supported. ' +
      'Whoever pulls it in is at the top of the list — either raise it there or ' +
      'set an overrides entry (until 05.10. there was one at ^13).',
  );
});

test('no minimatch below 11.0.1 in the dependency tree', () => {
  // GHSA-g3hv-75wg-m249 via archiver → readdir-glob; held by the overrides entry.
  // Counter-check (01.11.2026): package-lock.json from e21f747 (minimatch 10.2.6) → red.
  const lock = require(path.join(__dirname, '..', '..', 'package-lock.json'));
  const versions = Object.entries(lock.packages || {})
    .filter(([p]) => p.endsWith('node_modules/minimatch'))
    .map(([p, v]) => [p, v.version.split('.').map(Number)]);
  assert.ok(versions.length > 0, 'minimatch not in the lockfile — does the search still work?');
  const previous = versions
    .filter(([, [a, b, c]]) => a < 11 || (a === 11 && b === 0 && c < 1))
    .map(([p, v]) => `${p}@${v.join('.')}`);
  assert.deepEqual(previous, []);
});
