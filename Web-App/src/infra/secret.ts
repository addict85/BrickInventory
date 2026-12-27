import { config } from './config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, DATA_DIR } from './appPaths';
import { processWide } from './processWide';
import { log } from './log';

/** A dump of the database or of data/ alone does not reveal the secrets:
 * the key is in DATA_KEY or in a file of its own
 * outside the data folder (DATA_KEY_FILE, default keys/). */
/** v2: AES-256-GCM with context (AAD); v1 without, only readable for re-encryption. */
const V1 = 'v1:',
  V2 = 'v2:';
/** The keys, read and derived once. */
const S = processWide('dataKey', () => ({
  loaded: null as Buffer | null,
  previous: undefined as Buffer | null | undefined,
  oldV2: null as Buffer | null,
  v2: null as Buffer | null,
}));

export function keyFile(): string {
  return config().dataKeyFile || path.join(APP_ROOT, 'keys', 'data-key');
}

/** The location used by older installations; it is part of every backup of data/, so the key leaves it. */
function oldKeyFile(): string {
  return path.join(DATA_DIR, '.datenschluessel');
}

/** File names before and after the English rename, both ways: an own compose file may still
 * name the old file after the key service renamed it, or the new one before. */
// compat: data-key-old-file-names
const RENAMED: Record<string, string> = {
  'data-key': 'datenschluessel',
  'data-key.old': 'datenschluessel.alt',
  datenschluessel: 'data-key',
  'datenschluessel.alt': 'data-key.old',
};

function otherName(file: string): string | null {
  const other = RENAMED[path.basename(file)];
  return other ? path.join(path.dirname(file), other) : null;
}

function readSecretKey(file: string): Buffer | null {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  const k = Buffer.from(raw.trim(), 'base64');
  if (k.length !== 32) throw new Error(`${file} holds no data key (32 bytes as base64, openssl rand -base64 32)`);
  return k;
}

/** The configured file, or else the same file under its other name. */
function readKeyOrRenamed(file: string): Buffer | null {
  const k = readSecretKey(file);
  if (k) return k;
  const other = otherName(file);
  const found = other ? readSecretKey(other) : null;
  if (found) log.warn(`⚠️  [secret] ${file} is missing; using ${other} (UPGRADE.md#schluessel-ordner).`);
  return found;
}

/** A key that has to stay in data/ is in every backup of it: in operation that ends the start
 * (startup/database.ts turns this into StartRefused), elsewhere it is only warned about. */
export class DataKeyInDataFolder extends Error {
  override name = 'DataKeyInDataFolder';
}

function refuseOrWarn(why: string): void {
  const message =
    `[secret] ${why} It lies in every backup of data/ — start refused in operation. ` +
    'Steps in UPGRADE.md#datenschluessel-ort.';
  if (config().operation) throw new DataKeyInDataFolder(message);
  log.warn(`⚠️  ${message}`);
}

/** Writes completely first, then links: link() never replaces a key a second process saved first,
 * and nobody reads a half-written file. Returns the key that is now in the file. */
function saveKey(file: string, key: Buffer): Buffer {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}`;
  fs.writeFileSync(tmp, key.toString('base64'), { mode: 0o600 });
  try {
    fs.linkSync(tmp, file);
    return key;
  } catch (e) {
    // Only a faster second process is fine: a key that was never saved would lock away all secrets
    // at the next start, so any other failure stops this one.
    const theirs = readSecretKey(file);
    if (!theirs) throw e;
    return theirs;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** The key in data/ leaves it: moved to `file` when no copy outside data/ exists (`kept` null),
 * deleted when one does. */
function leaveDataFolder(previous: string, file: string, key: Buffer, kept: string | null): void {
  if (!kept) {
    // A Docker secret is the host's file; the server must not try to create it.
    if (file.startsWith('/run/secrets/')) {
      refuseOrWarn(`The data key lies in ${previous}, the Docker secret ${file} is missing.`);
      return;
    }
    let saved: Buffer;
    try {
      saved = saveKey(file, key);
    } catch (e) {
      refuseOrWarn(`The data key lies in ${previous} and cannot be moved to ${file} (${(e as Error).message}).`);
      return;
    }
    if (!saved.equals(key))
      throw new Error(
        `two different data keys: ${file} and ${previous}. Keep the valid one, remove the other (UPGRADE.md).`,
      );
  }
  try {
    fs.rmSync(previous);
    log.warn(`⚠️  [secret] The data key moved out of the data folder: ${previous} removed, the key is ${kept ?? file}.`);
  } catch (e) {
    refuseOrWarn(`${previous} is a copy of the data key and cannot be deleted (${(e as Error).message}).`);
  }
}

/** Warns about keys under names from before and takes the one in data/ out of it. */
function settleOlder(file: string, previous: string, own: boolean, older: { f: string }[], k: Buffer): void {
  const outside = older.filter(o => o.f !== previous);
  if (!own && outside[0])
    log.warn(`⚠️  [secret] ${file} is missing; using ${outside[0].f} (UPGRADE.md#schluessel-ordner).`);
  for (const o of outside.slice(own ? 0 : 1)) log.warn(`⚠️  [secret] ${o.f} is a copy of ${file} — please delete it.`);
  if (older.some(o => o.f === previous)) leaveDataFolder(previous, file, k, own ? file : (outside[0]?.f ?? null));
}

/** Order: DATA_KEY, the own file, a key under a name from before (with a warning); if
 * everything is missing, the own file is created. Older keys that differ stop the start:
 * guessing would lock away whatever the other one encrypted. A key in data/ leaves it.
 * The server start asks existingDataKey() first (startup/database.ts prepareDataKey). */
export function dataKey(): Buffer {
  const k = existingDataKey();
  if (k) return k;
  const file = keyFile();
  // A missing Docker secret is a deployment error: a fresh key would lock away every stored secret.
  if (file.startsWith('/run/secrets/'))
    throw new Error(
      `Docker secret ${file} missing: compose.data-key-secret.yaml expects ./secrets/data_key (UPGRADE.md#datenschluessel-secret)`,
    );
  S.loaded = saveKey(file, crypto.randomBytes(32));
  return S.loaded;
}

/** The key if one exists anywhere dataKey() looks, without creating one. */
export function existingDataKey(): Buffer | null {
  if (S.loaded) return S.loaded;
  const env = config().dataKey;
  if (env) {
    const k = Buffer.from(env, 'base64');
    if (k.length !== 32) throw new Error('DATA_KEY muss 32 Byte als base64 sein (openssl rand -base64 32)');
    S.loaded = k;
    return k;
  }
  const file = keyFile(),
    previous = oldKeyFile();
  const older = [otherName(file), path.join(APP_ROOT, 'schluessel', 'datenschluessel'), previous]
    .filter((f, i, all): f is string => f !== null && f !== file && all.indexOf(f) === i)
    .map(f => ({ f, k: readSecretKey(f) }))
    .filter((o): o is { f: string; k: Buffer } => o.k !== null);
  const own = readSecretKey(file);
  const k = own ?? older[0]?.k ?? null;
  const differing = older.find(o => k && !o.k.equals(k));
  if (k && differing)
    throw new Error(
      `two different data keys: ${file} and ${differing.f}. Keep the valid one, remove the other (UPGRADE.md).`,
    );
  if (!k) return null;
  settleOlder(file, previous, own !== null, older, k);
  S.loaded = k;
  return k;
}

/** The previous key of a rotation: what only it opens stays readable until startup
 * rewrites it (scripts/ops/rotate-data-key.sh). Missing file: no rotation. */
export function oldKey(): Buffer | null {
  if (S.previous !== undefined) return S.previous;
  const appConfig = config();
  const raw = appConfig.dataKeyOld
    ? Buffer.from(appConfig.dataKeyOld, 'base64')
    : appConfig.dataKeyOldFile
      ? readKeyOrRenamed(appConfig.dataKeyOldFile)
      : null;
  if (raw?.equals(dataKey())) {
    log.warn('⚠️ [secret] DATA_KEY_ALT is the same key as the current one — no rotation.');
    S.previous = null;
    return null;
  }
  S.previous = raw;
  return raw;
}

function oldV2Key(): Buffer | null {
  const a = oldKey();
  if (!a) return null;
  S.oldV2 ??= Buffer.from(crypto.hkdfSync('sha256', a, Buffer.alloc(0), 'brickinventory/geheimnis/v2', 32));
  return S.oldV2;
}

/** What and which row a ciphertext applies to (AAD in AES-GCM): copied into another
 * column, another account or another row, it is unreadable. */
export type Context = string & { readonly __context: true };
export function context(purpose: string, ...basis: (string | number)[]): Context {
  return JSON.stringify([purpose, ...basis.map(String)]) as Context;
}

/** An own subkey for v2: the same raw key otherwise also serves v1 and searchValue(). */
function v2Key(): Buffer {
  S.v2 ??= Buffer.from(crypto.hkdfSync('sha256', dataKey(), Buffer.alloc(0), 'brickinventory/geheimnis/v2', 32));
  return S.v2;
}

/** The tag length is fixed: otherwise GCM would also accept a truncated tag when opening,
 * and 4 bytes could be brute-forced. */
const IV = 12,
  TAG = 16;

function seal(key: Buffer, data: Buffer, aad: Context | null): Buffer {
  const iv = crypto.randomBytes(IV);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG });
  if (aad !== null) c.setAAD(Buffer.from(aad, 'utf8'));
  const content = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), content]);
}

/** null if key, content or context do not match. */
function open(key: Buffer, raw: Buffer, aad: Context | null): Buffer | null {
  if (raw.length < IV + TAG) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV), { authTagLength: TAG });
    if (aad !== null) d.setAAD(Buffer.from(aad, 'utf8'));
    d.setAuthTag(raw.subarray(IV, IV + TAG));
    return Buffer.concat([d.update(raw.subarray(IV + TAG)), d.final()]);
  } catch {
    return null;
  }
}

function warn(what: string): void {
  log.warn(`⚠️ [secret] ${what} does not match the data key (DATA_KEY or DATA_KEY_FILE) or belongs somewhere else.`);
}

export function isEncrypted(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(V2);
}

export function encrypt(plaintext: string | null | undefined, k: Context): string | null {
  if (plaintext === null || plaintext === undefined || plaintext === '') return plaintext ?? null;
  return V2 + seal(v2Key(), Buffer.from(String(plaintext), 'utf8'), k).toString('base64');
}

/** Only v2: plaintext and v1 are read only by the re-encryption at startup (readOldValue). */
export function decrypt(value: string | null | undefined, k: Context): string | null {
  if (value === null || value === undefined) return null;
  if (value === '') return '';
  if (!isEncrypted(value)) {
    warn('a stored value without v2 encryption');
    return null;
  }
  const raw = Buffer.from(value.slice(V2.length), 'base64');
  const plain = open(v2Key(), raw, k) ?? withOldKey(raw, k);
  if (plain === null) warn('a stored secret');
  return plain === null ? null : plain.toString('utf8');
}

function withOldKey(raw: Buffer, k: Context): Buffer | null {
  const a = oldV2Key();
  return a ? open(a, raw, k) : null;
}

/** A bearer secret the browser keeps in a cookie: a copy of the cookie jar alone is useless, and
 * the context binds it to one cookie. base64url needs no escaping in a cookie. */
export function encryptCookie(plaintext: string, purpose: string): string {
  return seal(v2Key(), Buffer.from(plaintext, 'utf8'), context('cookie', purpose)).toString('base64url');
}

/** null for a foreign or altered value; no warning, the value comes from the client. */
export function decryptCookie(value: string, purpose: string): string | null {
  const raw = Buffer.from(value, 'base64url');
  const k = context('cookie', purpose);
  const plain = open(v2Key(), raw, k) ?? withOldKey(raw, k);
  return plain === null ? null : plain.toString('utf8');
}

/** For re-encryption: v2, v1 (without context) and plaintext from before the encryption. */
export function readOldValue(value: string | null | undefined, k: Context): string | null {
  if (value === null || value === undefined) return null;
  if (isEncrypted(value)) return decrypt(value, k);
  if (!value.startsWith(V1)) return value;
  const plain = open(dataKey(), Buffer.from(value.slice(V1.length), 'base64'), null);
  if (plain === null) warn('a stored secret (v1)');
  return plain === null ? null : plain.toString('utf8');
}

/** The new value; undefined if there is nothing to do or it is unreadable (row stays). */
export function rekey(value: string | null | undefined, k: Context): string | null | undefined {
  if (!value) return undefined;
  if (isEncrypted(value)) {
    const raw = Buffer.from(value.slice(V2.length), 'base64');
    if (!oldV2Key() || open(v2Key(), raw, k) !== null) return undefined;
    const plain = withOldKey(raw, k);
    return plain === null ? undefined : encrypt(plain.toString('utf8'), k);
  }
  const plain = readOldValue(value, k);
  return plain === null ? undefined : encrypt(plain, k);
}

/** HMAC instead of a hash: small value ranges (card numbers with a fixed prefix)
 * could otherwise be brute-forced. One key per purpose. */
export function searchValue(purpose: string, value: string): string {
  return searchValueWith(dataKey(), purpose, value);
}

/** The same search value under the previous key while a rotation is running. */
export function searchValueOld(purpose: string, value: string): string | null {
  const a = oldKey();
  return a ? searchValueWith(a, purpose, value) : null;
}

function searchValueWith(key: Buffer, purpose: string, value: string): string {
  const k = Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), `brickinventory/suche/${purpose}`, 32));
  return crypto.createHmac('sha256', k).update(value, 'utf8').digest('hex');
}

/** Only hex reaches timingSafeEqual: a non-ASCII signature of the same string length has
 * more bytes and would throw (a 500 instead of "link invalid"). */
export function sameSignature(expected: string, given: string): boolean {
  return (
    /^[0-9a-f]{64}$/.test(given) &&
    expected.length === given.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given))
  );
}

/** A PDF never starts like this. */
const HEADER1 = Buffer.from('BIENC1\n', 'ascii');
const HEADER2 = Buffer.from('BIENC2\n', 'ascii');
const beginsWith = (data: Buffer, header: Buffer) => data.subarray(0, header.length).equals(header);

export function isEncryptedBuffer(data: Buffer): boolean {
  return beginsWith(data, HEADER2);
}

export function encryptBuffer(data: Buffer, k: Context): Buffer {
  return Buffer.concat([HEADER2, seal(v2Key(), data, k)]);
}

/** Only BIENC2 with a matching context; otherwise null. */
export function decryptBuffer(data: Buffer, k: Context): Buffer | null {
  const raw = data.subarray(HEADER2.length);
  const plain = isEncryptedBuffer(data) ? (open(v2Key(), raw, k) ?? withOldKey(raw, k)) : null;
  if (plain === null) warn('an encrypted file');
  return plain;
}

/** A BIENC2 file that only the previous key opens, with the new one; otherwise undefined. */
export function rekeyBuffer(data: Buffer, k: Context): Buffer | undefined {
  if (!isEncryptedBuffer(data) || !oldV2Key()) return undefined;
  const raw = data.subarray(HEADER2.length);
  if (open(v2Key(), raw, k) !== null) return undefined;
  const plain = withOldKey(raw, k);
  return plain === null ? undefined : encryptBuffer(plain, k);
}

/** For re-encryption: BIENC2, BIENC1 and unencrypted files. */
export function readOldBuffer(data: Buffer, k: Context): Buffer | null {
  if (isEncryptedBuffer(data)) return decryptBuffer(data, k);
  if (!beginsWith(data, HEADER1)) return data;
  const plain = open(dataKey(), data.subarray(HEADER1.length), null);
  if (plain === null) warn('an encrypted file (BIENC1)');
  return plain;
}

/** @internal only tests read it */
export function _forgetKey() {
  S.loaded = null;
  S.v2 = null;
  S.previous = undefined;
  S.oldV2 = null;
}
