/** What the app learns about a refused attestation. The internal reason stays in the log; the app needs to know which
 * advice fits: trying again, or that this device can never be bound and the operator has to decide. */

/** Machine-readable reasons (docs/SECURITY-DESIGN.md, “Device-bound app tokens”); a client treats an unknown one like
 * `invalid` and goes by `permanent`. */
type RefusalReason =
  | 'no_attestation'
  | 'software_key'
  | 'bootloader_unlocked'
  | 'boot_unverified'
  | 'foreign_app'
  | 'unknown_root'
  | 'revoked'
  | 'patch_level'
  | 'expired'
  | 'challenge'
  | 'server_not_ready'
  | 'invalid';

export interface AttestationRefusal {
  reason: RefusalReason;
  /** true: no attempt of this app on this device can succeed as things are. */
  permanent: boolean;
}

const PUBLIC: Readonly<Record<string, RefusalReason>> = {
  no_attestation: 'no_attestation',
  software_only: 'software_key',
  bootloader_unlocked: 'bootloader_unlocked',
  boot_unverified: 'boot_unverified',
  no_root_of_trust: 'boot_unverified',
  no_app: 'foreign_app',
  foreign_package: 'foreign_app',
  foreign_signature: 'foreign_app',
  unknown_root: 'unknown_root',
  root_expired: 'unknown_root',
  revoked: 'revoked',
  patch_level_old: 'patch_level',
  link_expired: 'expired',
  challenge: 'challenge',
  bind_nonce: 'challenge',
  revocation_list_missing: 'server_not_ready',
};

/** A new key with a new challenge, or a moment's patience, gets past these. */
const TEMPORARY: ReadonlySet<RefusalReason> = new Set(['expired', 'challenge', 'server_not_ready']);

export function refusalOf(internal: string): AttestationRefusal {
  const reason = PUBLIC[internal.replace(/^link_\d+_/, 'link_')] ?? 'invalid';
  return { reason, permanent: !TEMPORARY.has(reason) };
}
