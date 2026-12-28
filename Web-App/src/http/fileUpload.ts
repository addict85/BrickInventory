import type { AppConfig } from '../infra/config';
import multer from 'multer';
import crypto from 'node:crypto';
import type { Request } from 'express';
import { fromTable } from '../infra/validate';
import { failDomain, fileError } from '../infra/errorTexts';
import fs from 'node:fs';
import path from 'node:path';

export type UploadLimits = Pick<AppConfig, 'uploadQuotaMb' | 'uploadTotalMb'>;

/** For every form with a file: without limits multer would take arbitrarily many
 * fields of 1 MB each and arbitrarily many files into memory. */
export const FORM_LIMITS = { files: 1, fields: 20, fieldSize: 64 * 1024, parts: 21, headerPairs: 200 };

/** What a form may carry beside its file: every field at its largest plus room for the part headers. */
export const FORM_ENVELOPE_BYTES = FORM_LIMITS.fields * FORM_LIMITS.fieldSize + 64 * 1024;

/** Large enough for a BrickLink inventory export, small enough for
 * `memoryStorage`, which keeps the whole file in memory. */
const CSV_MAX_BYTES = 15 * 1024 * 1024;

/** memoryStorage: the imports parse the file immediately and never store it. */
export const csvReceive = multer({
  storage: multer.memoryStorage(),
  limits: { ...FORM_LIMITS, fileSize: CSV_MAX_BYTES },
});

/** About 20,000 items; each costs queries when mapping, the CSV limit would be
 * a multiple of what a real list needs. */
const XML_MAX_BYTES = 4 * 1024 * 1024;

export const xmlReceive = multer({
  storage: multer.memoryStorage(),
  limits: { ...FORM_LIMITS, fileSize: XML_MAX_BYTES },
});

const IDENTIFIER: Record<string, Buffer> = {
  'application/pdf': Buffer.from('%PDF-'),
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff]),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
};

/** The sender sets the MIME type; without this look, arbitrary content could sit
 * under `.pdf`, which the server would deliver as application/pdf. */
async function contentFitsToType(file: string, mime: string): Promise<boolean> {
  const key = Object.hasOwn(IDENTIFIER, mime) ? IDENTIFIER[mime] : undefined;
  if (!key) return false;
  const header = Buffer.alloc(key.length);
  const fd = await fs.promises.open(file, 'r');
  try {
    await fd.read(header, 0, header.length, 0);
  } finally {
    await fd.close();
  }
  return header.equals(key);
}

/** The per-file limit does not stop anyone who sends a hundred files — and all
 * accounts share one disk. */
function uploadQuotaBytes(k: UploadLimits): number {
  return k.uploadQuotaMb * 1024 * 1024;
}

function uploadTotalBytes(k: UploadLimits): number {
  return k.uploadTotalMb * 1024 * 1024;
}

/** What is on disk, from the rows that own the files (migration 0252): no folder is read. */
export interface UploadSpace {
  uploadedBytes(account: number): Promise<number>;
  uploadBytesTotal(): Promise<number>;
}

/** Uploads can be private (invoices): readable only by the service, even
 * if the folder already existed with looser permissions. */
export async function privateFolder(root: string, name: string): Promise<string> {
  const folder = path.join(root, name);
  await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
  for (const o of [root, folder]) await fs.promises.chmod(o, 0o700);
  return folder;
}

/** A file into an account's private folder: extension from the MIME type, never
 * from the client's name; the name random so that it cannot be guessed. */
export function privateReceive(o: {
  folder: (req: Request) => Promise<string>;
  prefix: (req: Request) => string;
  types: Record<string, string>;
  maxBytes: number;
}) {
  return multer({
    storage: multer.diskStorage({
      destination: (req, _file, cb) => {
        o.folder(req).then(
          d => cb(null, d),
          (e: Error) => cb(e, ''),
        );
      },
      filename: (req, file, cb) => {
        const ext = fromTable(o.types, file.mimetype);
        if (!ext) return cb(fileError('unsupported_type', 'file_type_wrong'), '');
        cb(null, `${o.prefix(req).replace(/[^a-z0-9-]/gi, '_')}_${crypto.randomBytes(12).toString('hex')}${ext}`);
      },
    }),
    limits: { ...FORM_LIMITS, fileSize: o.maxBytes },
    fileFilter: (_req, file, cb) => {
      if (fromTable(o.types, file.mimetype)) cb(null, true);
      else cb(fileError('unsupported_type', 'file_type_wrong'));
    },
  });
}

/** Bytes accepted but not yet booked by their row, in total and per account. Read from the database first,
 * then checked and booked without another await: two concurrent uploads of this process cannot both take
 * the same last megabytes, and uploads of other accounts never wait for each other. A second web process
 * has its own bookings; checkReceivedFile catches what both let through. */
const pending = { total: 0, byAccount: new Map<number, number>() };

/** Before writing: checks quota (with `account`) and total limit against the booked bytes plus the open
 * bookings and books `length`. Content-Length includes the form envelope, so it is never smaller; without one
 * the route passes its largest file. @returns the release, for when the request has ended */
export async function reserveUpload(
  length: number,
  k: UploadLimits,
  space: UploadSpace,
  account?: number,
): Promise<() => void> {
  const [own, total] = await Promise.all([
    account === undefined ? 0 : space.uploadedBytes(account),
    space.uploadBytesTotal(),
  ]);
  const ownPending = account === undefined ? 0 : (pending.byAccount.get(account) ?? 0);
  if (account !== undefined && own + ownPending + length > uploadQuotaBytes(k))
    failDomain('too_large', 'upload_quota_full', { mb: k.uploadQuotaMb });
  if (total + pending.total + length > uploadTotalBytes(k))
    failDomain('storage_full', 'upload_total_full', { mb: k.uploadTotalMb });
  pending.total += length;
  if (account !== undefined) pending.byAccount.set(account, ownPending + length);
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    pending.total -= length;
    if (account === undefined) return;
    const left = (pending.byAccount.get(account) ?? 0) - length;
    if (left > 0) pending.byAccount.set(account, left);
    else pending.byAccount.delete(account);
  };
}

/** The path comes from the request (multer); the service does not touch what would lie outside the storage.
 * @internal only tests read it */
export function insideRoot(root: string, file: string): string {
  const w = path.resolve(root);
  const d = path.resolve(file);
  if (!d.startsWith(w + path.sep)) throw new Error(`upload outside of ${w}`);
  return d;
}

/** After writing: readable only by the service, content matches the type, and the quota holds even
 * without Content-Length (chunked) or with a second web process. Otherwise the file is gone again. */
export async function checkReceivedFile(
  root: string,
  received: string,
  mime: string,
  k: UploadLimits,
  space: UploadSpace,
  account: number,
): Promise<void> {
  const file = insideRoot(root, received);
  await fs.promises.chmod(file, 0o600);
  const { size } = await fs.promises.stat(file);
  const refusal = !(await contentFitsToType(file, mime))
    ? fileError('invalid', 'file_content_wrong')
    : (await space.uploadedBytes(account)) + size > uploadQuotaBytes(k)
      ? fileError('too_large', 'upload_quota_full', { mb: k.uploadQuotaMb })
      : (await space.uploadBytesTotal()) + size > uploadTotalBytes(k)
        ? fileError('storage_full', 'upload_total_full', { mb: k.uploadTotalMb })
        : null;
  if (!refusal) return;
  await fs.promises.rm(file, { force: true });
  throw refusal;
}
