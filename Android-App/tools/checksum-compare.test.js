/**
 * The summary of the checksums job (`checksum-compare.py`), run against small metadata files: one
 * component new, one removed and one with a different checksum at the same version.
 * Runs in android.yml, job contract.
 *
 * Counter-checks:
 *   in compare() `sa != sn` replaced by `False` → red “a changed checksum with the same version stands out”;
 *   new_k and gone_k swapped → red “new and removed components …”;
 *   in trust_markdown() `added = []` → red “a newly trusted key …”; sorting without `not` (regex last) → red too;
 *   in markdown() `new_groups = []` → red “a new group stands open …”.
 *   (01.12.2026, after the move from JUnit: `added = []` repeated against this file, seen red)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checksum-compare-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
function file(content) {
  const f = path.join(dir, `f${n++}.xml`);
  fs.writeFileSync(f, content);
  return f;
}

function compare(old, newValue) {
  const r = spawnSync('python3', [path.join(__dirname, 'checksum-compare.py'), old, newValue], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 0, `${r.error ?? ''}${r.stdout}${r.stderr}`);
  return r.stdout + r.stderr;
}

const metadata = (...components) => file(`<?xml version="1.0" encoding="UTF-8"?>
<verification-metadata xmlns="https://schema.gradle.org/dependency-verification"><components>
${components.map(([group, version, sha]) =>
    `<component group="${group}" name="x" version="${version}"><artifact name="x-${version}.jar"><sha256 value="${sha}"/></artifact></component>`).join('\n')}
</components></verification-metadata>`);

const old = metadata(['a.bleibt', '1.0', 'aaaa'], ['b.geht', '1.0', 'bbbb'], ['c.kippt', '2.0', '1111']);
const newValue = metadata(['a.bleibt', '1.0', 'aaaa'], ['d.kommt', '3.0', 'dddd'], ['c.kippt', '2.0', '2222']);

test('a changed checksum with the same version stands out', () => {
  const text = compare(old, newValue);
  assert.ok(text.includes('| 1 | 1 | 1 |'), text);
  assert.ok(text.includes('| `c.kippt:x:2.0` | `x-2.0.jar` | checksum |'), text);
});

const keys = (...items) => file(`<?xml version="1.0" encoding="UTF-8"?>
<verification-metadata xmlns="https://schema.gradle.org/dependency-verification"><configuration><trusted-keys>
${items.join('\n')}
</trusted-keys></configuration><components/></verification-metadata>`);

test('a newly trusted key with a group regex is highlighted at the front', () => {
  const previous = '<trusted-key id="AAAA" group="org.alt"/>';
  const text = compare(keys(previous), keys(previous,
    '<trusted-key id="BBBB" group="org.einzeln" name="x" version="1.0"/>',
    '<trusted-key id="CCCC"><trusting group="^com[.]neu($|([.].*))" regex="true"/></trusted-key>'));
  assert.ok(text.includes('### Newly trusted keys (2)'), text);
  const regex = text.indexOf('| `CCCC` | `^com[.]neu($\\|([.].*))` | * | * | **YES');
  const single = text.indexOf('| `BBBB` | `org.einzeln` | x | 1.0 | no |');
  assert.ok(regex >= 0 && regex < single, text);
  assert.ok(!text.includes('`AAAA`'), 'the old key is not new');
});

test('a new group stands open, a known one does not', () => {
  const text = compare(old, metadata(['a.bleibt', '1.0', 'aaaa'], ['a.bleibt', '2.0', 'eeee'],
    ['d.kommt', '3.0', 'dddd'], ['c.kippt', '2.0', '1111']));
  const marker = '### New groups (1) — please review';
  const section = text.includes(marker) ? text.split(marker)[1].split('<details>')[0] : '';
  assert.ok(section.includes('- `d.kommt`') && !section.includes('a.bleibt'), text);
});

test('new and removed components are listed separately', () => {
  const text = compare(old, newValue);
  assert.match(text, /New \(1\)[^<]*<\/summary>\s*- `d.kommt:x:3.0`/);
  assert.match(text, /Removed \(1\)[^<]*<\/summary>\s*- `b.geht:x:1.0`/);
  assert.ok(compare(path.join(dir, 'fehlt.xml'), newValue).includes('| 3 | 0 | 0 |'), 'without an old file everything is new');
});
