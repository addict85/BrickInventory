/** Brick Owl's catalog API. Prices and numbers come as whole lists once a day, never per item: the daily price
 * file allows six downloads, and Brick Owl asks tools to store the number lists instead of looking them up. */
import readline from 'node:readline';
import { z } from 'zod';
import { fetchHttps, openHttps, excerpt, FetchError } from '../src/infra/fetch';
import { apiUserAgent } from '../src/infra/appVersion';
import type { ClientsAccess } from './access';

const BASE = 'https://api.brickowl.com/v1/';
const HOSTS = ['api.brickowl.com'] as const;
const JSON_AT_MOST = 64 * 1024 * 1024;
/** Announced as up to 50 MB; with room, because a cut-off file would silently lose prices. */
const CSV_AT_MOST = 200 * 1024 * 1024;

export type BoItemType = 'Part' | 'Set' | 'Minifigure' | 'Gear';
export type BoIdType = 'rebrickable_id' | 'bl_item_no' | 'set_number';
export const BO_PRICE_FILES = ['set', 'gear', 'minifigure', 'part'] as const;
export type BoPriceFile = (typeof BO_PRICE_FILES)[number];

/** One item in one condition, in pounds. */
export interface BoPrice {
  boid: string;
  condition: 'N' | 'U';
  avg: number;
  qavg: number;
  min: number;
  max: number;
  quantity: number;
}

const IdList = z.object({ boids: z.union([z.record(z.string(), z.array(z.coerce.string())), z.tuple([])]) });
const Lookup = z.object({ boids: z.array(z.coerce.string()) });
const Colors = z.record(z.string(), z.looseObject({ bl_ids: z.array(z.coerce.string()).optional() }));

/** The status in the text decides what the administrator reads: 401 and 403 mean the key (management/service.ts). */
const refused = (status: number, method: string, body: string) =>
  Object.assign(new Error(`Brick Owl ${status} for ${method}: ${excerpt(body)}`), { status });

const COLUMNS = { N: 'new', U: 'used' } as const;
const money = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Reads the rows by their header, as Brick Owl adds and moves columns. What was sold in the last six months
 * counts; without a sale the current offers do, the same order as at BrickLink. */
function priceRowReader(header: string): (line: string) => BoPrice[] {
  const at = new Map(header.split(',').map((name, i) => [name.replace(/^\uFEFF/, '').trim(), i]));
  const need = ['boid'];
  for (const c of Object.values(COLUMNS))
    for (const p of ['6months', 'current'])
      need.push(...['average', 'qty_average', 'min', 'max'].map(f => `${p}_${f}_${c}`));
  const missing = need.filter(n => !at.has(n));
  if (missing.length) throw new Error(`Brick Owl price file without the columns ${missing.slice(0, 4).join(', ')}`);
  return line => {
    const cells = line.split(',');
    const cell = (name: string) => cells[at.get(name) ?? -1];
    const boid = cell('boid')?.trim() ?? '';
    if (!/^\d+(-\d+)?$/.test(boid)) return [];
    return (['N', 'U'] as const).flatMap(condition => {
      const c = COLUMNS[condition];
      for (const period of ['6months', 'current']) {
        const of = (field: string) => money(cell(`${period}_${field}_${c}`));
        const avg = of('average'),
          qavg = of('qty_average');
        if (avg || qavg)
          return [
            {
              boid,
              condition,
              avg,
              qavg,
              min: of('min'),
              max: of('max'),
              quantity: Math.trunc(money(cell(`current_total_amount_${c}`))),
            },
          ];
      }
      return [];
    });
  };
}

export function createBrickowl(client: ClientsAccess) {
  const options = async (maxBytes: number, timeoutMs: number, signal?: AbortSignal) => {
    const key = await client.key('brickowl_api_key');
    if (!key) throw new Error('Brick Owl API key not configured');
    // Every request asks for its options, so none leaves uncounted; a whole price file counts as one call.
    const rl = await client.count('brickowl');
    if (!rl.allowed) throw new Error(`Brick Owl daily limit reached (${rl.limit} calls/day)`);
    return {
      hosts: HOSTS,
      maxBytes,
      timeoutMs,
      // A redirect would carry the key along; the API has none.
      redirects: 0,
      headers: { Authorization: `Bearer ${key}`, 'User-Agent': apiUserAgent() },
      ...(signal ? { signal } : {}),
    };
  };
  const address = (method: string, query: Record<string, string> = {}) =>
    `${BASE}${method}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`;

  async function get<T>(
    schema: z.ZodType<T>,
    method: string,
    query: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<T> {
    const r = await fetchHttps(address(method, query), await options(JSON_AT_MOST, 120_000, signal));
    const body = r.body.toString('utf8');
    if (r.status !== 200) throw refused(r.status, method, body);
    return schema.parse(JSON.parse(body));
  }

  return {
    async checkBrickowlAccess(): Promise<void> {
      await get(z.looseObject({}), 'user/details');
    },

    /** Every BOID of a type with its numbers in one numbering system. */
    async brickowlIds(type: BoItemType, idType: BoIdType, signal?: AbortSignal) {
      const { boids } = await get(IdList, 'catalog/id_list', { type, id_type: idType }, signal);
      return Object.entries(boids as Record<string, string[]>).flatMap(([boid, ids]) => ids.map(id => ({ boid, id })));
    },

    /** The BOIDs of one number, for an item that is newer than the stored lists. */
    async brickowlLookup(type: BoItemType, idType: BoIdType, id: string, signal?: AbortSignal): Promise<string[]> {
      return (await get(Lookup, 'catalog/id_lookup', { id, type, id_type: idType }, signal)).boids;
    },

    /** BrickLink colour number → Brick Owl colour number. */
    async brickowlColors(signal?: AbortSignal): Promise<{ blColor: number; boColor: number }[]> {
      const colors = await get(Colors, 'catalog/color_list', {}, signal);
      return Object.entries(colors)
        .flatMap(([bo, c]) => (c.bl_ids ?? []).map(bl => ({ blColor: Number(bl), boColor: Number(bo) })))
        .filter(p => Number.isInteger(p.blColor) && Number.isInteger(p.boColor));
    },

    /** The day's prices of a type, in blocks, so the file never lies in memory as a whole. */
    async *brickowlPrices(file: BoPriceFile, signal?: AbortSignal): AsyncGenerator<BoPrice[]> {
      const method = 'catalog/price_history_bulk';
      const r = await openHttps(address(method, { type: file }), await options(CSV_AT_MOST, 15 * 60_000, signal));
      if (r.status !== 200) {
        r.discard();
        throw refused(r.status, method, '');
      }
      const stream = r.stream();
      // readline swallows an error of its input: without this a cut-off file would pass for a complete one.
      let broken: unknown = null;
      stream.once('error', e => {
        broken = e;
      });
      let read: ReturnType<typeof priceRowReader> | null = null;
      let block: BoPrice[] = [];
      for await (const line of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
        if (!read) read = priceRowReader(line);
        else block.push(...read(line));
        if (block.length >= 5000) {
          yield block;
          block = [];
        }
      }
      if (broken) throw broken;
      if (!stream.readableEnded) throw new FetchError('network', `Brick Owl price file ${file} ended early`);
      if (block.length) yield block;
    },
  };
}
