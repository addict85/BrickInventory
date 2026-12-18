/** The web app's side of the QR pairing: the code it shows, the pairing's state and the comparison code. */
import { z } from 'zod';
import { whole } from './base';

export const QrToken = z.looseObject({
  success: z.literal(true),
  token: z.string(),
  pairing: whole,
  expires_in: whole,
  url: z.string(),
  token_days: whole.nullable(),
  fp: z.string().optional(),
  cert_sha256: z.string().optional(),
  leaf: z.string().optional(),
});

export const QrPairingState = z.looseObject({
  success: z.literal(true),
  state: z.enum(['open', 'waiting', 'confirmed', 'collected', 'rejected', 'expired']),
  device: z.string().nullable(),
  ip_range: z.string().nullable(),
});

export const QrCompareCode = z.looseObject({ success: z.literal(true), code: z.string() });
