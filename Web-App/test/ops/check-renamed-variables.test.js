/**
 * scripts/checks/check-renamed-variables.js on planted trees: compose.yaml and scripts/ops must use exactly
 * the old names compat.json lists for them; a pair used but not listed, a listed pair used nowhere and a
 * default taken from another setting (not a rename) are told apart.
 *
 * Counter-checks (20.12.2026, each alone):
 *   A  the loop over the listed pairs removed → red: “a listed pair used nowhere is reported”
 *   B  SETTING dropped from the patterns of the scripts → red: “a pair used but not listed is reported”
 *      (the setting call goes unseen)
 *   C  NOT_RENAMES emptied → red: “a tree where all agree passes” (TRUST_PROXY reported)
 *   D  (02.01.2027) the last loop of check() removed → red: “a variable compose hands on without its old name …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { check } = require('../../scripts/checks/check-renamed-variables.js');

/** @param {Record<string, { old: string, read: string[] }>} variables @param {Record<string, string>} files */
function run(variables, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-renamed-'));
  const all = {
    'compat.json': JSON.stringify({ entries: [{ id: 'env-renamed-variables', variables }] }),
    'scripts/ops/.keep': '',
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  try {
    return check(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const LISTED = {
  SECRETS_DIR: { old: 'GEHEIMNIS_ORDNER', read: ['compose', 'scripts'] },
  BACKUP_PLAINTEXT: { old: 'BACKUP_KLARTEXT', read: ['scripts'] },
  ROLE: { old: 'ROLLE', read: ['server'] },
};
const AGREEING = {
  'compose.yaml':
    '# ${NEW:-${OLD:-…}} in a comment\nx: ${SECRETS_DIR:-${GEHEIMNIS_ORDNER:-./secrets}}\ny: ${TRUST_PROXY:-${PROXY_IP:-1}}\n',
  'scripts/ops/a.sh':
    'D=$(setting SECRETS_DIR GEHEIMNIS_ORDNER "")\nP=$(setting BACKUP_PLAINTEXT BACKUP_KLARTEXT "")\n',
};

test('a tree where all agree passes', () => {
  assert.deepEqual(run(LISTED, AGREEING), []);
});

test('a pair used but not listed is reported', () => {
  assert.deepEqual(run(LISTED, { ...AGREEING, 'scripts/ops/b.sh': 'X=$(setting CA_DIR CA_ORDNER "")\n' }), [
    'scripts/ops/b.sh: CA_DIR falls back to CA_ORDNER, not listed for scripts',
  ]);
});

test('a listed pair used nowhere is reported', () => {
  assert.deepEqual(run(LISTED, { ...AGREEING, 'compose.yaml': 'x: ${SECRETS_DIR:-./secrets}\n' }), [
    'compat.json: SECRETS_DIR → GEHEIMNIS_ORDNER listed for compose, used nowhere there',
  ]);
});

test('a variable compose hands on without its old name is reported', () => {
  const withRole = (/** @type {string} */ line) => ({
    ...AGREEING,
    'compose.yaml': `${AGREEING['compose.yaml']}${line}\n`,
  });
  assert.deepEqual(run(LISTED, withRole('z: ${ROLE:-web}')), ['compose.yaml: ROLE without its old name ROLLE']);
  assert.deepEqual(run(LISTED, withRole('z: web # not ${ROLE}')), []);
});
