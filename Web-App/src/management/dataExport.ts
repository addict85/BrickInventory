/** Backup of the settings (JSON) and the inventory data (ZIP with CSVs), plus
 * importing a settings file. The routes only pass through. */
import { Readable, type Writable } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { EXPORT_TMP_DIR } from '../infra/appPaths';
import { logAndContinue, withoutMissingFile } from '../infra/error';
import type { z } from 'zod';
import { SECRET_KEYS, isMasked, isValidGlobalValue } from '../settings';
import { DAILY_JOBS } from './timesOfDay';
import { rescheduleJobs } from './service';
import { jsonOrNull } from '../infra/validate';
import { failDomain } from '../infra/errorTexts';
import { ConfigExport } from '../contract/settings';
import type { ManagementContext } from './context';

/** Mail server, registration and API keys are only accepted by the form, with password. */
export const isSensitive = (k: string) =>
  k.startsWith('smtp_') || k === 'registration_enabled' || /api_key$|^bricklink_(consumer|token)/.test(k);

/** Global values only for admins: the import only accepts them from them, and
 * SMTP data is none of a sub-account's business. */
export async function exportConfig(k: ManagementContext, uid: number, admin: boolean, name: string | null) {
  return {
    exported_at: k.clock.date().toISOString(),
    exported_by: name,
    version: '3.0',
    global: admin ? await k.settings.globalValuesWithoutSecrets() : {},
    user_settings: await k.settings.userSettings(uid),
  };
}

/** The finished archive on disk: sent without a database connection, removed afterwards. */
export interface ExportFile {
  size: number;
  /** Sends the file and removes it, also when the client leaves or the deadline runs out. */
  writeTo(target: Writable): Promise<void>;
}

/** A client that reads slower than this only holds one of the few export slots. */
const SEND_DEADLINE_MS = 10 * 60_000;
/** A process that died while exporting leaves its file; the next export removes it. */
const LEFTOVER_MS = 60 * 60_000;

/** Everything in the same archive: the configuration exports cannot carry inventory data. One transaction,
 * so the five files show the same moment; it writes to a temporary file, so a slow download never keeps a
 * pool connection and its transaction open (the pool is small, the idle limit 60 s). */
export async function dataZip(k: ManagementContext, uid: number): Promise<ExportFile> {
  await fs.promises.mkdir(EXPORT_TMP_DIR, { recursive: true });
  await removeLeftovers(k.clock.now());
  const file = path.join(EXPORT_TMP_DIR, `${randomUUID()}.zip`);
  const discard = () => fs.promises.rm(file, { force: true }).catch(logAndContinue('export:remove'));
  try {
    await k.transact(async t => {
      const out = fs.createWriteStream(file, { mode: 0o600 });
      // The file counts only once it is closed, not when the archive has handed over its last byte.
      await Promise.all([
        zipCsvs(
          {
            'sets.csv': t.sets.setsCsvChunks(uid),
            // German on purpose: file names in the archive the user keeps
            'teile.csv': t.inventory.partsCsvChunks(uid),
            'minifiguren.csv': t.inventory.minifigsCsvChunks(uid),
            // German on purpose: file names in the archive the user keeps
            'merkliste.csv': t.wanted.wantedListCsvChunks(uid),
            'preisalarme.csv': t.priceAlerts.priceAlertsCsvChunks(uid),
          },
          out,
        ).catch((e: unknown) => {
          out.destroy();
          throw e;
        }),
        finished(out),
      ]);
    });
    const { size } = await fs.promises.stat(file);
    return {
      size,
      writeTo: target =>
        pipeline(fs.createReadStream(file), target, { signal: AbortSignal.timeout(SEND_DEADLINE_MS) }).finally(discard),
    };
  } catch (e) {
    await discard();
    throw e;
  }
}

async function removeLeftovers(now: number): Promise<void> {
  const names = await fs.promises.readdir(EXPORT_TMP_DIR).catch(withoutMissingFile('export:leftover', []));
  for (const name of names) {
    const file = path.join(EXPORT_TMP_DIR, name);
    const stat = await fs.promises.stat(file).catch(withoutMissingFile('export:leftover', null));
    if (stat && now - stat.mtimeMs > LEFTOVER_MS)
      await fs.promises.rm(file, { force: true }).catch(logAndContinue('export:leftover'));
  }
}

/** Level 6: CSV compresses almost as well as at 9, at a fraction of the CPU of the shared process. */
const ZIP_LEVEL = 6;

async function* withBom(chunks: AsyncIterable<string>): AsyncGenerator<string, void, undefined> {
  // Without it Excel reads the umlauts as Latin-1.
  yield '\uFEFF';
  yield* chunks;
}

/** One entry after the other, each pulled from its source only as fast as the target takes it. Rejects on
 * the first error of a source or the archive; archiver alone would then wait for an end that never comes. */
async function zipCsvs(files: Record<string, AsyncIterable<string>>, target: Writable): Promise<void> {
  // archiver 8 is an ES module; from CommonJS only require() works, no import.
  const { ZipArchive } = require('archiver') as { ZipArchive: new (o: object) => ZipArchiveHandle };
  const archive = new ZipArchive({ zlib: { level: ZIP_LEVEL } });
  let fail: (e: Error) => void = () => {};
  const failed = new Promise<never>((_, reject) => {
    fail = reject;
  });
  archive.on('error', fail);
  archive.pipe(target);
  for (const [name, chunks] of Object.entries(files)) {
    const source = Readable.from(withBom(chunks), { objectMode: false });
    source.once('error', (e: Error) => {
      archive.abort();
      fail(e);
    });
    archive.append(source, { name });
  }
  await Promise.race([archive.finalize(), failed]);
}

interface ZipArchiveHandle {
  on(e: 'error', f: (e: Error) => void): void;
  pipe(out: Writable): void;
  append(content: Readable, o: { name: string }): void;
  abort(): void;
  finalize(): Promise<void>;
}

const GLOBAL_IMPORT = [
  'bricklink_consumer_key',
  'bricklink_consumer_secret',
  'bricklink_token',
  'bricklink_token_secret',
  'brickowl_api_key',
  'price_service',
  'brickset_api_key',
  'rebrickable_api_key',
  'price_job_interval_minutes',
  'price_cache_ttl',
  'api_limit_rebrickable',
  'api_limit_bricklink',
  'api_limit_brickset',
  'api_limit_brickowl',
  'registration_enabled',
  'default_price_condition',
  'voucher_country',
  'gift_card_balance_lookup',
  'brickinstructions_scans',
  ...DAILY_JOBS.map(j => `job_time_${j.name}`),
].filter(k => !isSensitive(k));
const ACCOUNT_IMPORT = ['currency', 'user_default_condition'];

/** An import file comes from anywhere: schema (KonfigExport), rules per key
 * (GLOBAL_RULES) and without the sensitive keys that would need a confirmation. */
type GlobalImport = NonNullable<z.output<typeof ConfigExport>['global']>;

/** Exports before migration 0137 name the voucher country in German. */
// compat: import-old-export-names
function withVoucherCountry(raw: GlobalImport | undefined): GlobalImport | undefined {
  return raw && 'gutschein_land' in raw && !('voucher_country' in raw)
    ? { ...raw, voucher_country: raw.gutschein_land }
    : raw;
}

/** All or nothing for invalid values; @returns how many were written. */
async function importGlobal(k: ManagementContext, uid: number, global: GlobalImport): Promise<number> {
  if (GLOBAL_IMPORT.some(k => global[k] !== undefined && !isValidGlobalValue(k, global[k])))
    failDomain('invalid', 'value_invalid');
  const changed: string[] = [];
  let imported = 0;
  for (const key of GLOBAL_IMPORT.filter(k => global[k] !== undefined)) {
    // Masked values from older exports must not overwrite real keys.
    if (SECRET_KEYS.has(key) && isMasked(global[key])) continue;
    if (String(global[key]) !== String((await k.settings.globalValue(key)) ?? '')) changed.push(key);
    await k.settings.setGlobalValue(key, global[key]);
    imported++;
  }
  if (changed.length)
    await k.accountAdmin.rememberAdminAction(uid, uid, 'settings_changed', `Import: ${changed.join(', ')}`);
  return imported;
}

export async function importConfig(k: ManagementContext, uid: number, admin: boolean, file: Buffer) {
  const read = jsonOrNull(file.toString('utf-8'));
  const checked = read ? ConfigExport.safeParse(read.value) : null;
  if (!checked?.success) failDomain('invalid', 'json_invalid');
  const { global: raw, user_settings: account } = checked.data;
  const global = withVoucherCountry(raw);
  let imported = 0;
  const smtpSkipped = global ? Object.keys(global).filter(isSensitive) : [];
  if (global && admin) imported += await importGlobal(k, uid, global);
  // Central place: an imported currency change triggers the price job.
  for (const key of ACCOUNT_IMPORT.filter(k => account?.[k] !== undefined)) {
    await k.settings.setUserSetting(uid, key, account![key]);
    imported++;
  }
  // Only admins: otherwise every account could clear the price cache with a one-line file.
  if (admin) await rescheduleJobs(k);
  // The UI words the scope in the reader's language (settings.import_scope.*).
  if (!admin) return { imported, scope: 'user' as const, smtp_skipped: [] };
  return { imported, scope: 'all' as const, smtp_skipped: smtpSkipped };
}
