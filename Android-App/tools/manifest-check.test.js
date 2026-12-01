/**
 * `manifest-check.py` against outputs in the format of `aapt2 dump xmltree --file AndroidManifest.xml`,
 * with the real allow lists. Runs in android.yml, job contract.
 *
 * Counter-checks:
 *   the comparison with the allow list deleted → red “a foreign exported component …”
 *   the check for debuggable deleted → red “a debuggable …”
 *   ProfileInstallReceiver again in manifest-exported.txt → red “removed library components …”
 *   the loop over uses-permission deleted → red “a permission outside the list …”
 *   REQUEST_INSTALL_PACKAGES back in manifest-permissions.txt → red “installing packages is not allowed …”
 *   the check of the datatransport backends deleted → red “a telemetry backend of ML Kit …”
 *   (01.12.2026, after the move from JUnit: the debuggable check repeated against this file, seen red)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-check-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;

function check(text) {
  const f = path.join(dir, `m${n++}.txt`);
  fs.writeFileSync(f, text);
  const r = spawnSync('python3', [path.join(__dirname, 'manifest-check.py'), f,
    path.join(__dirname, 'manifest-exported.txt'), path.join(__dirname, 'manifest-permissions.txt')],
  { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.error, undefined, String(r.error));
  return [r.status, r.stdout + r.stderr];
}

const A = 'http://schemas.android.com/apk/res/android';

function component(kind, name, exported, right) {
  let s = `      E: ${kind} (line=10)\n` +
    `        A: ${A}:name(0x01010003)="${name}" (Raw: "${name}")\n` +
    `        A: ${A}:exported(0x01010010)=${exported}\n`;
  if (right) s += `        A: ${A}:permission(0x01010006)="${right}" (Raw: "${right}")\n`;
  return s;
}

const right = (name) => `    E: uses-permission (line=16)\n      A: ${A}:name(0x01010003)="${name}" (Raw: "${name}")\n`;

function manifest(components = [], { application = '', rights = ['android.permission.INTERNET', 'android.permission.CAMERA'] } = {}) {
  return `N: android=${A} (line=2)\n` +
    '  E: manifest (line=2)\n' +
    '    A: package="ch.brickinventoryapp" (Raw: "ch.brickinventoryapp")\n' +
    rights.map(right).join('') +
    '    E: application (line=80)\n' +
    `      A: ${A}:allowBackup(0x01010280)=false\n` +
    application + components.join('');
}

const good = [
  component('activity', 'ch.brickinventoryapp.app.MainActivity', true),
  component('activity', 'ch.brickinventoryapp.app.MessageEntryPoint', false),
  component('receiver', 'ch.brickinventoryapp.app.widget.CollectionWidgetReceiver', true, 'android.permission.BIND_APPWIDGET'),
  component('service', 'androidx.work.impl.background.systemjob.SystemJobService', true, 'android.permission.BIND_JOB_SERVICE'),
];

test('the expected manifest passes', () => {
  const [code, text] = check(manifest(good));
  assert.equal(code, 0, text);
});

test('a foreign exported component stands out, even with a wrong permission', () => {
  const [code, text] = check(manifest([...good, component('provider', 'com.beispiel.Offen', true)]));
  assert.equal(code, 1, text);
  assert.ok(text.includes('com.beispiel.Offen'), text);
  const [code2, text2] = check(manifest([component('activity', 'ch.brickinventoryapp.app.MainActivity', true),
    component('receiver', 'ch.brickinventoryapp.app.widget.CollectionWidgetReceiver', true)]));
  assert.equal(code2, 1, text2);
  assert.ok(text2.includes('BIND_APPWIDGET'), text2);
});

// Both come from libraries; the manifest removes them.
test('removed library components are not in the allow list', () => {
  for (const [kind, name, permission] of [
    ['receiver', 'androidx.profileinstaller.ProfileInstallReceiver', 'android.permission.DUMP'],
    ['service', 'com.google.android.gms.auth.api.signin.RevocationBoundService',
      'com.google.android.gms.auth.api.signin.permission.REVOCATION_NOTIFICATION'],
  ]) {
    const [code, text] = check(manifest([...good, component(kind, name, true, permission)]));
    assert.equal(code, 1, text);
  }
});

test('a debuggable APK, backup or cleartext stand out', () => {
  assert.equal(check(manifest(good, { application: `      A: ${A}:debuggable(0x0101000f)=true\n` }))[0], 1);
  assert.equal(check(manifest(good, { application: `      A: ${A}:usesCleartextTraffic(0x010104ec)=true\n` }))[0], 1);
  const backup = manifest(good).replace('allowBackup(0x01010280)=false', 'allowBackup(0x01010280)=true');
  assert.equal(check(backup)[0], 1);
});

test('without recognizable components the format is wrong, not the manifest good', () => {
  assert.equal(check(manifest())[0], 1);
  assert.equal(check('irgendwas\n')[0], 1);
});

test('a permission outside the list or testOnly stands out', () => {
  const [code, text] = check(manifest(good, { rights: ['android.permission.INTERNET', 'android.permission.READ_PHONE_STATE'] }));
  assert.equal(code, 1, text);
  assert.ok(text.includes('READ_PHONE_STATE'), text);
  assert.equal(check(manifest(good, { application: `      A: ${A}:testOnly(0x01010272)=true\n` }))[0], 1);
});

// The app comes from Google Play and installs nothing itself.
test('installing packages is not allowed, the release check rejects it', () => {
  const [code, text] = check(manifest(good, { rights: ['android.permission.INTERNET', 'android.permission.REQUEST_INSTALL_PACKAGES'] }));
  assert.equal(code, 1, text);
  assert.ok(text.includes('REQUEST_INSTALL_PACKAGES'), text);
});

// ML Kit reports usage data via Google's datatransport; the app removes its backend.
test('a telemetry backend of ML Kit stands out, the service without backend does not', () => {
  const service = component('service', 'com.google.android.datatransport.runtime.backends.TransportBackendDiscovery', false);
  const backend = '        E: meta-data (line=6)\n' +
    `          A: ${A}:name(0x01010003)="backend:com.google.android.datatransport.cct.CctBackendFactory" ` +
    '(Raw: "backend:com.google.android.datatransport.cct.CctBackendFactory")\n' +
    `          A: ${A}:value(0x01010024)="cct" (Raw: "cct")\n`;
  const [without, text] = check(manifest([...good, service]));
  assert.equal(without, 0, text);
  const [withBackend, text2] = check(manifest([...good, service + backend]));
  assert.equal(withBackend, 1, text2);
  assert.ok(text2.includes('CctBackendFactory'), text2);
});
