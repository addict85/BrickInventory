import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../infra/appPaths';
import { encryptBuffer, decryptBuffer, isEncryptedBuffer, readOldBuffer, context, rekeyBuffer } from '../infra/secret';
import { withoutMissingFile } from '../infra/error';

/** The PDFs carry the card number and PIN in plain text; encrypted, a copy of
 * data/ without the key does not give them away. */
export const VOUCHER_DIR = path.join(DATA_DIR, 'vouchers');

/** Even a path from our own database must belong to the account; `base + sep`,
 * otherwise vouchers/12 would count as being under vouchers/1. */
export function voucherFile(userId: number, pdfPath: string): string | null {
  const base = path.resolve(VOUCHER_DIR, String(userId));
  const target = path.resolve(VOUCHER_DIR, pdfPath);
  return target.startsWith(base + path.sep) ? target : null;
}

/** The location under vouchers/ is the context, so a file copied elsewhere stays unreadable. The tag
 * 'gutschein-pdf' is part of the AAD of files on disk and must never change. */
function fileContext(file: string) {
  return context('gutschein-pdf', path.relative(VOUCHER_DIR, file).split(path.sep).join('/'));
}

/** Only the finished file gets its name. */
export async function writeVoucherPdf(file: string, pdf: Buffer): Promise<void> {
  await replaceFile(file, encryptBuffer(pdf, fileContext(file)));
}

async function replaceFile(file: string, content: Buffer): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const part = `${file}.${process.pid}.part`;
  await fs.promises.writeFile(part, content, { mode: 0o600 });
  await fs.promises.rename(part, file);
}

/** null if the key or location do not match, or the file is unencrypted. */
export async function readVoucherPdf(file: string): Promise<Buffer | null> {
  return decryptBuffer(await fs.promises.readFile(file), fileContext(file));
}

/** If the file is missing, the page is regenerated without aborting the export. */
export async function readVoucherPdfOrNothing(file: string | null): Promise<Buffer | null> {
  if (!file) return null;
  return readVoucherPdf(file).catch(withoutMissingFile('voucher:read-pdf', null));
}

/** Unencrypted and BIENC1 files to BIENC2, on every start; BIENC2 stays, unless
 * `all` (key rotation): then anything only the previous key opens is renewed. */
// compat: secrets-v1-upgrade
export async function encryptLegacyVoucherFiles(o: { all?: boolean } = {}): Promise<number> {
  const accounts = await fs.promises.readdir(VOUCHER_DIR).catch(withoutMissingFile('voucher:list', [] as string[]));
  let n = 0;
  for (const account of accounts.filter(k => /^\d+$/.test(k))) {
    const dir = path.join(VOUCHER_DIR, account);
    if (!(await fs.promises.stat(dir)).isDirectory()) continue;
    for (const name of (await fs.promises.readdir(dir)).filter(f => /^\d+\.pdf$/.test(f)))
      if (await encryptFile(path.join(dir, name), !!o.all)) n++;
  }
  return n;
}

/** @returns whether the file was written anew. */
async function encryptFile(file: string, all: boolean): Promise<boolean> {
  const raw = await fs.promises.readFile(file);
  if (isEncryptedBuffer(raw)) {
    const fresh = all ? rekeyBuffer(raw, fileContext(file)) : undefined;
    if (!fresh) return false;
    await replaceFile(file, fresh);
    return true;
  }
  const plain = readOldBuffer(raw, fileContext(file));
  if (!plain) return false;
  await writeVoucherPdf(file, plain);
  return true;
}
