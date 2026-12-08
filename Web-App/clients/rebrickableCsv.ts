/** Rebrickable's daily catalog files (gzip CSV). Through fetch.ts like
 * every other request: host list, size cap, total deadline and abort. */
import fs from 'node:fs';
import { createGunzip } from 'node:zlib';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { openHttps, FetchError } from '../src/infra/fetch';

const CSV_BASIS = 'https://cdn.rebrickable.com/media/downloads/';
const CSV_HOSTS = ['cdn.rebrickable.com'] as const;
/** inventory_parts.csv.gz is about 30 MB packed, about 1 GB unpacked. */
const PACKED_AT_MOST = 256 * 1024 * 1024;
const UNPACKED_AT_MOST = 4 * 1024 * 1024 * 1024;
const DEADLINE_MS = 30 * 60_000;

export interface CsvDownload {
  signal?: AbortSignal;
  /** Packed bytes read and the announced total (0: unknown). */
  atProgress?: (bytes: number, total: number) => void;
}

/** Unpacks `file` (e.g. parts.csv.gz) into `target`. Only dump names pass, so a caller cannot steer the
 * download to another path of the host. */
export async function loadCatalogCsv(file: string, target: string, o: CsvDownload = {}): Promise<void> {
  if (!/^[a-z_]+\.csv\.gz$/.test(file)) throw new FetchError('address', `unknown catalog file: ${file.slice(0, 60)}`);
  const a = await openHttps(CSV_BASIS + file, {
    hosts: CSV_HOSTS,
    maxBytes: PACKED_AT_MOST,
    timeoutMs: DEADLINE_MS,
    ...(o.signal ? { signal: o.signal } : {}),
  });
  if (a.status !== 200) {
    a.discard();
    throw new FetchError('network', `HTTP ${a.status} for ${file}`);
  }
  const total = Number(a.head['content-length']) || 0;
  let read = 0,
    unpacked = 0;
  const counter = new Transform({
    transform(piece: Buffer, _k, next) {
      read += piece.length;
      o.atProgress?.(read, total);
      next(null, piece);
    },
  });
  // A gzip bomb ends at the cap, not at the disk.
  const deckel = new Transform({
    transform(piece: Buffer, _k, next) {
      unpacked += piece.length;
      next(
        unpacked > UNPACKED_AT_MOST
          ? new FetchError('too-large', `${file} unpacks to over ${UNPACKED_AT_MOST} bytes`)
          : null,
        piece,
      );
    },
  });
  // An abort ends the request (fetch.ts) and thereby the whole chain.
  await pipeline(a.stream(), counter, createGunzip(), deckel, fs.createWriteStream(target));
}
