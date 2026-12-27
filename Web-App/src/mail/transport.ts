// Sending: SMTP connection, sender address, console output without a mail server.
// Skeleton and texts of the mails: template.ts and mailer.ts.

import nodemailer from 'nodemailer';
import tls from 'node:tls';
import type { PeerCertificate } from 'node:tls';
import type { MailContext } from './context';
import addressparser from 'nodemailer/lib/addressparser';
import { senderUsable } from '../infra/mailSender';
import { emailValid } from '../infra/validate';
import { errorMessage } from '../infra/error';
import { resolveOn, mailServerAddress } from '../infra/targetAddress';
import { log } from '../infra/log';
const setting = (k: MailContext, key: string) => k.settings.globalValue(key, '');

function normalizeFingerprint(value: unknown): string {
  return String(value ?? '')
    .replace(/[\s:]/g, '')
    .toUpperCase();
}

/** Verification stays on: a self-signed certificate comes in as PEM; a
 * fingerprint pins exactly one and replaces the hostname check. */
async function getTransporter(k: MailContext) {
  const host = await setting(k, 'smtp_host');
  const port = parseInt((await setting(k, 'smtp_port')) || '587', 10);
  const user = await setting(k, 'smtp_user');
  const pass = await setting(k, 'smtp_pass');
  const secure = (await setting(k, 'smtp_secure')) === '1';
  const ca = (await setting(k, 'smtp_tls_ca')).trim();
  const fp = normalizeFingerprint(await setting(k, 'smtp_tls_fingerprint'));
  if (!host || !user) return null;
  // Resolved and checked here, then connected to exactly this address; the name stays for SNI and the certificate.
  const address = await resolveOn(host, ip => mailServerAddress(ip));
  const checkPeer = (name: string, cert: PeerCertificate) => {
    if (!fp) return tls.checkServerIdentity(name, cert);
    if (normalizeFingerprint(cert.fingerprint256) === fp) return undefined;
    return Object.assign(new Error(`fingerprint ${cert.fingerprint256} is not the configured one`), {
      code: 'SMTP_FINGERPRINT',
    });
  };
  // requireTLS: without STARTTLS in the EHLO reply nodemailer would otherwise fall back
  // to plain text and send password and reset links readable across the network.
  return nodemailer.createTransport({
    host: address,
    ...(address !== host ? { servername: host } : {}),
    port,
    secure,
    requireTLS: !secure,
    auth: { user, pass },
    tls: {
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      checkServerIdentity: checkPeer,
      ...(ca ? { ca } : {}),
    },
    connectionTimeout: 10000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });
}

const CERTIFICATE_ERRORS = new Set([
  'SMTP_FINGERPRINT',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

type SmtpFailure = 'smtp_certificate' | 'smtp_no_starttls' | 'smtp_error';
export type SendResult =
  | { success: true; mode: 'smtp' | 'console'; messageId?: string }
  | { success: false; mode: 'smtp'; code: 'recipient_invalid' }
  | { success: false; mode: 'smtp'; code: SmtpFailure; vars: { reason: string } };

/** A code instead of a sentence: the route translates it into the requester's language; a certificate
 * error tells the administrator what to enter. `text` is for the log. */
function smtpFailure(e: unknown): {
  code: SmtpFailure;
  vars: { reason: string };
  text: string;
} {
  const code = String((e as { code?: unknown; cause?: { code?: unknown } })?.code ?? '');
  const cause = String((e as { cause?: { code?: unknown } })?.cause?.code ?? '');
  const reason = errorMessage(e);
  const certificate =
    CERTIFICATE_ERRORS.has(code) || CERTIFICATE_ERRORS.has(cause) || /certificate|fingerprint/i.test(reason);
  const noStarttls = code === 'ETLS' && /upgrading connection with STARTTLS/.test(reason);
  return {
    code: certificate ? 'smtp_certificate' : noStarttls ? 'smtp_no_starttls' : 'smtp_error',
    vars: { reason },
    text: reason,
  };
}

/** Whoever had set the dropped exception "do not verify certificate" learns about it at startup. */
// compat: smtp-insecure-tls-notice
export async function reportSmtpLegacySetting(k: MailContext): Promise<boolean> {
  if ((await setting(k, 'smtp_insecure_tls')) !== '1') return false;
  log.warn(
    '⚠️  [mailer] smtp_insecure_tls is no longer evaluated: the mail server certificate is now verified. ' +
      'For a self-signed certificate enter the certificate (PEM) or its SHA-256 fingerprint under Menu → Settings → Email.',
  );
  return true;
}

/** A sender stored before saving checked it: every mail fails, so the start says so and the settings page too. */
export async function reportUnusableSender(k: MailContext): Promise<boolean> {
  if (senderUsable(await setting(k, 'smtp_from'))) return false;
  log.warn(
    '⚠️  [mailer] No mail goes out: the stored sender is not usable. ' +
      'Enter an address, with or without a name, under Menu → Settings → Email: BrickInventory <noreply@example.org>',
  );
  return true;
}

async function getFrom(k: MailContext) {
  return (await setting(k, 'smtp_from')) || 'BrickInventory Manager <noreply@brickinventory.local>';
}

/** No token without MAIL_CONSOLE_WITH_TOKEN=1: the console reaches app_logs, and NODE_ENV is set to
 * development too easily. The link comes from the sender, so input cannot slip in a foreign URL.
 * @internal only tests read it */
export function linkForConsole(link: string | undefined, flag: string | undefined): string | null {
  const url = link && /^https?:\/\/\S+$/.test(link) ? link : null;
  if (!url) return null;
  return flag === '1' ? url : url.replace(/([?&#]token=)[^&#\s]+/g, '$1…');
}

/** The console ends up in app_logs, which every administrator reads; in full only with the developer flag, like the links. */
function maskAddress(address: string, full: boolean): string {
  if (full) return address;
  const at = address.lastIndexOf('@');
  return at < 1 ? '…' : `${address[0]}…${address.slice(at)}`;
}

/** For nodemailer the string must be exactly this one address, otherwise the
 * mail would go to a different one than the checked one (display name, list). */
function isSingleRecipient(to: string): boolean {
  const list = emailValid(to) ? addressparser(to, { flatten: true }) : [];
  return list.length === 1 && list[0]!.address === to && !list[0]!.name;
}

/** Without SMTP to the console; `html` and `text` optional because the console
 * only reads `text`. */
export async function sendMail(
  k: MailContext,
  {
    to,
    subject,
    html,
    text,
    link: realLink,
  }: {
    to: string;
    subject: string;
    html?: string;
    text?: string;
    link?: string;
  },
): Promise<SendResult> {
  if (!isSingleRecipient(to)) {
    log.warn(`📧 recipient rejected (${maskAddress(to, k.config.mailConsoleWithToken)}): not a single plain address`);
    return { success: false, code: 'recipient_invalid', mode: 'smtp' };
  }
  let transporter: Awaited<ReturnType<typeof getTransporter>>;
  try {
    transporter = await getTransporter(k);
  } catch (e) {
    // Exception: the response carries the failure (success: false); smtpFailure() gives the text without credentials.
    const f = smtpFailure(e);
    log.error(`📧 SMTP error (${maskAddress(to, k.config.mailConsoleWithToken)}):`, f.text);
    return { success: false, code: f.code, vars: f.vars, mode: 'smtp' };
  }
  const from = await getFrom(k);
  if (!transporter) {
    const link = linkForConsole(realLink, k.config.mailConsoleWithToken ? '1' : undefined);
    log.info('\n══════════════════════════════════════════════════');
    log.info('📧  Email (SMTP not configured):');
    log.info(`    To:      ${maskAddress(to, k.config.mailConsoleWithToken)}`);
    log.info(`    Subject: ${subject}`);
    if (link) log.info(`    Link:    ${link}`);
    log.info('══════════════════════════════════════════════════\n');
    return { success: true, mode: 'console' };
  }
  try {
    const sender = addressparser(from, { flatten: true })[0]?.address;
    const info = await transporter.sendMail({
      from,
      to,
      subject,
      text,
      html,
      ...(sender ? { envelope: { from: sender, to: [to] } } : {}),
    });
    log.info(`📧 Email sent to ${maskAddress(to, k.config.mailConsoleWithToken)}: ${info.messageId}`);
    return { success: true, mode: 'smtp', messageId: info.messageId };
  } catch (e) {
    const f = smtpFailure(e);
    log.error(`📧 SMTP error (${maskAddress(to, k.config.mailConsoleWithToken)}):`, f.text);
    return { success: false, code: f.code, vars: f.vars, mode: 'smtp' };
  }
}

export async function testSmtp(k: MailContext) {
  try {
    const transporter = await getTransporter(k);
    // A code instead of a sentence: testSmtp() does not know who is asking.
    if (!transporter) return { success: false as const, code: 'smtp_not_configured' as const };
    await transporter.verify();
    return { success: true as const };
  } catch (e) {
    const { code, vars } = smtpFailure(e);
    return { success: false as const, code, vars };
  }
}
