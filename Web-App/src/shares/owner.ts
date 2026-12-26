/** The owner's side of shares: create, list, extend, revoke, send again. */
import { asLanguage, LANGUAGES, failDomain, notFound, type Language } from '../infra/errorTexts';
import { emailValid } from '../infra/validate';
import { viaTls } from '../infra/baseUrl';
import { tlsState } from '../infra/tlsRoot';
import { checkRequester } from '../infra/accountContext';
import { devicesNameValid } from '../account';
import type { SharesContext } from './context';
import { underLimit } from './guest';
import type { AccessEntry, ShareRow } from './repository/shares';
import {
  ACTIVE_SHARES_MAX,
  DEFAULT_VALID_DAYS,
  ENDED_KEEP_DAYS,
  MAX_VALID_DAYS,
  newSecret,
  onlyViews,
  pricesShown,
  secretHash,
  shareStatus,
} from './rules';

const DAY_MS = 86_400_000;
const EVENTS = ['code_sent', 'confirmed', 'opened'] as const;
const asEvent = (e: string) => EVENTS.find(x => x === e) ?? 'opened';
const RECENT = 10;
// Every invitation is a mail from the household's own sender to an address the account picks: without a
// limit of its own the server would be a relay. Create and resend count together; resend also per share.
const INVITES_PER_HOUR = { max: 10, windowMin: 60 };
const INVITES_PER_DAY = { max: 30, windowMin: 24 * 60 };
const RESENDS_PER_SHARE = { max: 3, windowMin: 24 * 60 };

export interface ShareInput {
  email: string;
  invitee_name: string;
  owner_name?: string | null | undefined;
  views: string[];
  show_purchase_prices?: boolean | undefined;
  valid_days?: number | undefined;
  language?: Language | undefined;
}

function asOwnerView(
  k: SharesContext,
  r: ShareRow & { devices?: number; unbound_devices?: number },
  log: AccessEntry[],
) {
  return {
    id: r.id,
    email: r.email,
    invitee_name: r.invitee_name,
    owner_name: r.owner_name,
    views: onlyViews(r.views),
    show_purchase_prices: pricesShown(r.views, r.show_purchase_prices),
    language: r.language,
    created_at: r.created_at,
    expires_at: r.expires_at,
    revoked_at: r.revoked_at,
    last_opened_at: r.last_opened_at,
    status: shareStatus(r, k.clock.now()),
    devices: r.devices ?? 0,
    unbound_devices: r.unbound_devices ?? 0,
    recent: recentOf(log, r.id).map(e => ({
      occurred_at: e.occurred_at,
      event: asEvent(e.event),
      client: e.client === 'app' ? ('app' as const) : ('web' as const),
    })),
  };
}

/** The newest sign-in events (code sent, device confirmed) and, apart from them, the newest opens: a
 * guest who keeps opening cannot push the confirmation of a new device out of the owner's view. */
function recentOf(log: AccessEntry[], share: number): AccessEntry[] {
  const own = log.filter(e => e.share_id === share);
  const signIns = own.filter(e => e.event !== 'opened').slice(0, RECENT);
  const opens = own.filter(e => e.event === 'opened').slice(0, RECENT);
  return own.filter(e => signIns.includes(e) || opens.includes(e));
}

/** Without mail the code cannot reach the guest by a second way, so creating waits for it. */
export async function listShares(k: SharesContext, uid: number) {
  checkRequester(uid);
  await k.repository.dropEnded(uid, ENDED_KEEP_DAYS);
  const rows = await k.repository.sharesOf(uid);
  const log = rows.length ? await k.repository.accessLogOf(rows.map(r => r.id)) : [];
  return {
    mail_ready: await k.mail.mailReady(),
    languages: [...LANGUAGES],
    shares: rows.map(r => asOwnerView(k, r, log)),
  };
}

/** The link carries the token in the fragment, out of server and proxy logs. `fp` only for an internal
 * CA, as in the QR code: the app pins that root with it (docs/sharing.md). */
async function shareLink(k: SharesContext, token: string): Promise<string> {
  const base = String(k.config.appBaseUrl ?? '').replace(/\/+$/, '');
  const ca = viaTls(base) ? await tlsState(k.config.caCertificate) : null;
  return `${base}/share#t=${token}${ca ? `&fp=${encodeURIComponent(ca.fp)}` : ''}`;
}

async function sendInvite(k: SharesContext, r: ShareRow, token: string): Promise<boolean> {
  const sent = await k.mail.mailShareInvite({
    to: r.email,
    inviteeName: r.invitee_name,
    ownerName: r.owner_name,
    lang: r.language,
    url: await shareLink(k, token),
    views: onlyViews(r.views),
    expiresAt: new Date(r.expires_at),
  });
  return sent.success && sent.mode === 'smtp';
}

function validDays(v: number | undefined): number {
  const days = v ?? DEFAULT_VALID_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_VALID_DAYS) failDomain('invalid', 'share_days_invalid');
  return days;
}

function cleanName(v: string | null | undefined): string {
  return String(v ?? '')
    .replace(/\p{Cc}/gu, '')
    .trim();
}

/** Both names stand in the subject and text of a mail from the server, so the rule of device names
 * applies: no address, domain or quote. A username may hold dots ("hans.meier"); as a fallback they
 * become spaces instead of refusing the owner a name they never typed. */
function mailNames(input: ShareInput, fallbackOwnerName: string) {
  const inviteeName = cleanName(input.invitee_name);
  const typed = cleanName(input.owner_name);
  const ownerName = typed || cleanName(fallbackOwnerName).replace(/\./g, ' ').trim();
  if (!inviteeName || inviteeName.length > 80 || !ownerName || ownerName.length > 80)
    failDomain('invalid', 'share_name_required');
  if (!devicesNameValid(inviteeName)) failDomain('invalid', 'share_name_invalid');
  if (!devicesNameValid(ownerName)) failDomain('invalid', 'share_owner_name_invalid');
  return { inviteeName, ownerName };
}

async function inviteBudget(k: SharesContext, uid: number): Promise<void> {
  await underLimit(k, `share-invite-hour|account:${uid}`, INVITES_PER_HOUR);
  await underLimit(k, `share-invite-day|account:${uid}`, INVITES_PER_DAY);
}

export async function createShare(k: SharesContext, uid: number, input: ShareInput, fallbackOwnerName: string) {
  checkRequester(uid);
  if (!(await k.mail.mailReady())) failDomain('unavailable', 'share_mail_not_ready');
  const email = String(input.email ?? '').trim();
  if (!emailValid(email)) failDomain('invalid', 'share_email_invalid');
  const { inviteeName, ownerName } = mailNames(input, fallbackOwnerName);
  const views = onlyViews(input.views ?? []);
  if (!views.length) failDomain('invalid', 'share_views_required');
  const days = validDays(input.valid_days);
  if ((await k.repository.activeShares(uid)) >= ACTIVE_SHARES_MAX)
    failDomain('conflict', 'too_many_shares', { n: ACTIVE_SHARES_MAX });
  await inviteBudget(k, uid);
  const language = input.language ?? String(await k.settings.userValue(uid, 'language', 'de'));
  const token = newSecret();
  const row = await k.repository.insertShare({
    uid,
    email,
    inviteeName,
    ownerName,
    views,
    showPurchasePrices: pricesShown(views, input.show_purchase_prices ?? true),
    language: asLanguage(language),
    tokenHash: secretHash(token),
    expiresAt: new Date(k.clock.now() + days * DAY_MS),
  });
  // A share whose invitation never left would be a link nobody holds.
  if (!(await sendInvite(k, row, token))) {
    await k.repository.deleteShare(uid, row.id);
    failDomain('upstream', 'share_mail_failed');
  }
  return asOwnerView(k, row, []);
}

async function ownShare(k: SharesContext, uid: number, id: number): Promise<ShareRow> {
  checkRequester(uid);
  return (await k.repository.shareOf(uid, id)) ?? notFound('share_not_found');
}

/** From today, not from the old end: "another 90 days" means what it says. */
export async function extendShare(k: SharesContext, uid: number, id: number, days: number | undefined) {
  const r = await ownShare(k, uid, id);
  if (r.revoked_at) failDomain('conflict', 'share_revoked');
  const row = await k.repository.setExpiry(uid, id, new Date(k.clock.now() + validDays(days) * DAY_MS));
  return asOwnerView(k, row ?? r, []);
}

export async function revokeShare(k: SharesContext, uid: number, id: number) {
  await ownShare(k, uid, id);
  const row = await k.transact(t => t.repository.revoke(uid, id));
  return asOwnerView(k, row ?? notFound('share_not_found'), []);
}

/** Only the hash is stored, so the same link cannot be sent twice: a new token replaces the old one, and the
 * devices that opened the old one open the new link again. */
export async function resendShare(k: SharesContext, uid: number, id: number) {
  const r = await ownShare(k, uid, id);
  const status = shareStatus(r, k.clock.now());
  if (status !== 'active') failDomain('gone', status === 'revoked' ? 'share_revoked' : 'share_expired');
  if (!(await k.mail.mailReady())) failDomain('unavailable', 'share_mail_not_ready');
  await underLimit(k, `share-resend|share:${id}`, RESENDS_PER_SHARE);
  await inviteBudget(k, uid);
  const token = newSecret();
  const row =
    (await k.transact(t => t.repository.rotateToken(uid, id, secretHash(token)))) ?? notFound('share_not_found');
  if (!(await sendInvite(k, row, token))) failDomain('upstream', 'share_mail_failed');
  return asOwnerView(k, row, []);
}
