/** A DER reader only for what key attestation needs: it throws
 * on every format error instead of guessing; an attacker determines the bytes. */

export interface Tlv {
  /** 0 universal, 1 application, 2 context-specific, 3 private */
  tagClass: number;
  number: number;
  constructed: boolean;
  content: Buffer;
}

export class TheError extends Error {}

const HIGHEST_NUMBER = 2 ** 21;

/** An element starting at [pos]; `end` points behind it. */
export function readTlv(b: Buffer, pos = 0): { tlv: Tlv; end: number } {
  let p = pos;
  const byte = () => {
    if (p >= b.length) throw new TheError('DER: abgeschnitten');
    return b[p++] as number;
  };
  const first = byte();
  let number = first & 0x1f;
  if (number === 0x1f) {
    number = 0;
    for (let b7 = byte(); ; b7 = byte()) {
      number = number * 128 + (b7 & 0x7f);
      if (number >= HIGHEST_NUMBER) throw new TheError('DER: tag too large');
      if (!(b7 & 0x80)) break;
    }
  }
  let length = byte();
  if (length === 0x80) throw new TheError('DER: indefinite length');
  if (length > 0x80) {
    const n = length & 0x7f;
    if (n > 3) throw new TheError('DER: length too large');
    length = 0;
    for (let i = 0; i < n; i++) length = length * 256 + byte();
  }
  if (p + length > b.length) throw new TheError('DER: length past the end');
  const tlv = { tagClass: first >> 6, number, constructed: !!(first & 0x20), content: b.subarray(p, p + length) };
  return { tlv, end: p + length };
}

/** Exactly one element, nothing behind it. */
export function readWhole(b: Buffer): Tlv {
  const { tlv, end } = readTlv(b);
  if (end !== b.length) throw new TheError('DER: bytes after the element');
  return tlv;
}

export function children(t: Tlv): Tlv[] {
  if (!t.constructed) throw new TheError('DER: not a constructed element');
  const list: Tlv[] = [];
  for (let p = 0; p < t.content.length; ) {
    const { tlv, end } = readTlv(t.content, p);
    list.push(tlv);
    p = end;
  }
  return list;
}

export const UNIVERSAL = {
  BOOLEAN: 1,
  INTEGER: 2,
  OCTET_STRING: 4,
  NULL: 5,
  OID: 6,
  ENUMERATED: 10,
  SEQUENCE: 16,
  SET: 17,
};

export function expect(t: Tlv | undefined, number: number, kind = 0): Tlv {
  if (!t || t.number !== number || t.tagClass !== kind) throw new TheError(`DER: Tag ${number} erwartet`);
  return t;
}

/** INTEGER or ENUMERATED, not negative and small enough for a number. */
export function theNumber(t: Tlv): number {
  if (t.tagClass !== 0 || (t.number !== UNIVERSAL.INTEGER && t.number !== UNIVERSAL.ENUMERATED))
    throw new TheError('DER: not an integer');
  if (!t.content.length || (t.content[0] as number) & 0x80) throw new TheError('DER: negative or empty integer');
  if (t.content.length > 7) throw new TheError('DER: integer too large');
  return t.content.reduce((n, x) => n * 256 + x, 0);
}
