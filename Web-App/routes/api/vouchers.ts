// For both apps: cookie and token. The work lives in src/vouchers/service.ts.
import type express from 'express';
import multer from 'multer';
import { FORM_LIMITS, totalSufficesFor } from '../../src/http/fileUpload';
import { FOREIGN_FILE_CSP } from '../../src/http/serveFile';
import { DomainError, fileError, type ErrorCode, failDomain } from '../../src/infra/errorTexts';
import { GAP_SEC, TICKET_SEC, readAs, masked, type VoucherRow } from '../../src/vouchers';
import { guardFor } from '../../src/account/http/inbox';
import { accountGate } from '../../src/account/http/requestLimits';
import { requireRevealRelease } from '../../src/account/http/revealRelease';
import { pageFrom } from '../../src/infra/page';
import { contractRouter, type ContractRequest, type Reply } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';

// Amount once as a number; `has_pdf` instead of the path, which is nobody's business.
function forOuter(row: VoucherRow) {
  return {
    id: row.id,
    ...masked(row),
    amount: Number(row.amount),
    currency: row.currency,
    has_pdf: !!row.pdf_path,
    created_at: row.created_at,
    updated_at: row.updated_at,
    // NULL goes along too: a balance never checked should differ from one that was.
    balance_checked_at: row.balance_checked_at,
  };
}

/** `waitSeconds` goes along, after that the frontend paces itself. */
function locked(reason: string, waitSeconds: number): never {
  const min = Math.ceil(waitSeconds / 60);
  const [code, vars]: [ErrorCode, Record<string, number>] =
    reason === 'konto'
      ? ['too_many_requests', { minutes: min }]
      : reason === 'botschutz'
        ? ['balance_bot_protection', { min }]
        : ['balance_interval', { sek: GAP_SEC, wait: waitSeconds }];
  throw new DomainError('too_many', code, vars, { reason, waitSeconds });
}

type Deps = Pick<Services, 'account' | 'vouchers' | 'config' | 'clock'>;

export function buildVouchersRouter(d: Deps) {
  const { requireToken } = guardFor(d.account);
  const router = contractRouter('/api/v2');

  /** PDF only: only text is read out, a photo the server could not read anyway. */
  const upload = multer({
    storage: multer.memoryStorage(),
    // 2 MB leaves room for a bundle PDF; more would only keep pdf-lib longer in memory.
    limits: { ...FORM_LIMITS, fileSize: 2 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      // Literal comparison: no inherited table value to be fooled by.
      if (file.mimetype === 'application/pdf') cb(null, true);
      else cb(fileError('unsupported_type', 'pdf_only'));
    },
  });
  router.endpoint('GET /api/v2/vouchers', requireToken, req => getVouchers(d, req));
  router.endpoint('POST /api/v2/vouchers', requireToken, req => postVouchers(d, req));
  router.endpoint(
    'POST /api/v2/vouchers/pdf',
    requireToken,
    accountGate('voucherPdf'),
    async (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      if (!(await totalSufficesFor(Number(req.headers['content-length']) || 0, d.config)))
        failDomain('storage_full', 'upload_total_full', { mb: d.config.uploadTotalMb });
      next();
    },
    upload.single('file'),
    req => postVouchersPdf(d, req),
  );

  // The batch paths BEFORE the :id paths: otherwise `:id` would catch the word "export".
  router.endpoint('POST /api/v2/vouchers/export/pdf-grant', requireToken, (req, res) =>
    postVouchersExportPdfGrant(d, req, res),
  );
  router.endpoint('GET /api/v2/vouchers/export/pdf', requireToken, (req, res) => getVouchersExportPdf(d, req, res));
  router.endpoint('PUT /api/v2/vouchers/:id', requireToken, req => putVouchers(d, req));
  router.endpoint('DELETE /api/v2/vouchers/:id', requireToken, req => deleteVouchers(d, req));
  router.endpoint('POST /api/v2/vouchers/:id/restore', requireToken, req => postVouchersRestore(d, req));
  router.endpoint('POST /api/v2/vouchers/:id/plaintext', requireToken, (req, res) =>
    postVouchersPlaintext(d, req, res),
  );
  router.endpoint('POST /api/v2/vouchers/:id/pdf-grant', requireToken, (req, res) => postVouchersPdfGrant(d, req, res));
  router.endpoint('GET /api/v2/vouchers/:id/pdf', requireToken, (req, res) => getVouchersPdf(d, req, res));
  router.endpoint('POST /api/v2/vouchers/:id/balance', requireToken, req => postVouchersBalance(d, req));
  return router;
}

async function getVouchers(d: Deps, req: ContractRequest<'GET /api/v2/vouchers'>) {
  const { entries, ...page } = pageFrom(await d.vouchers.voucherList(req.apiUser.user_id), req.queryArgs);
  return { vouchers: entries.map(forOuter), ...page };
}

async function postVouchers(d: Deps, req: ContractRequest<'POST /api/v2/vouchers'>) {
  return { voucher: forOuter(await d.vouchers.createVoucher(req.apiUser.user_id, req.input)) };
}

async function postVouchersPdf(d: Deps, req: ContractRequest<'POST /api/v2/vouchers/pdf'>) {
  if (!req.file) failDomain('invalid', 'no_file');
  const r = await d.vouchers.voucherFromPdf(req.apiUser.user_id, req.file.buffer, req.input);
  // Its own block so the frontend can tell from one field which case happened.
  if (r.kind === 'stapel') return { multiple: r.report };
  return { voucher: forOuter(r.row), parsed: readAs(r.parsed) };
}

// Showing or deleting a voucher needs only the login, as the owner decided; an app token
// still needs the device key's approval (`step` in the contract).
async function postVouchersExportPdfGrant(
  d: Deps,
  req: ContractRequest<'POST /api/v2/vouchers/export/pdf-grant'>,
  res: Reply<'POST /api/v2/vouchers/export/pdf-grant'>,
) {
  await requireRevealRelease(d.account, req, res);
  return { ticket: await d.vouchers.releasePdf(req.apiUser.user_id, null), valid_seconds: TICKET_SEC };
}

async function getVouchersExportPdf(
  d: Deps,
  req: ContractRequest<'GET /api/v2/vouchers/export/pdf'>,
  res: Reply<'GET /api/v2/vouchers/export/pdf'>,
) {
  const uid = req.apiUser.user_id;
  if (!(await d.vouchers.redeemTicket(req.queryArgs.ticket, uid, 'export')))
    failDomain('forbidden', 'pdf_grant_required');
  const { pdf, results } = await d.vouchers.exportVouchers(uid);
  const tag = d.clock.date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="brickinventory-gutscheine-${tag}.pdf"`);
  // base64: an umlaut in the reason would otherwise break the header line.
  res.setHeader('X-Gutschein-Befunde', Buffer.from(JSON.stringify(results), 'utf-8').toString('base64'));
  res.setHeader('Access-Control-Expose-Headers', 'X-Gutschein-Befunde');
  res.end(pdf);
}

async function putVouchers(d: Deps, req: ContractRequest<'PUT /api/v2/vouchers/:id'>) {
  const id = req.pathArgs.id;
  return { voucher: forOuter(await d.vouchers.changeVoucher(req.apiUser.user_id, id, req.input)) };
}

// Stays restorable for a few days (restoreVoucher), so a login is enough.
async function deleteVouchers(d: Deps, req: ContractRequest<'DELETE /api/v2/vouchers/:id'>) {
  const id = req.pathArgs.id;
  await d.vouchers.deleteVoucher(req.apiUser.user_id, id);
  return {};
}

async function postVouchersRestore(d: Deps, req: ContractRequest<'POST /api/v2/vouchers/:id/restore'>) {
  return { voucher: forOuter(await d.vouchers.restoreVoucher(req.apiUser.user_id, req.pathArgs.id)) };
}

async function postVouchersPlaintext(
  d: Deps,
  req: ContractRequest<'POST /api/v2/vouchers/:id/plaintext'>,
  res: Reply<'POST /api/v2/vouchers/:id/plaintext'>,
) {
  await requireRevealRelease(d.account, req, res);
  const id = req.pathArgs.id;
  const row = await d.vouchers.voucherPlaintext(req.apiUser.user_id, id);
  return { id: row.id, number: row.number, pin: row.pin };
}

async function postVouchersPdfGrant(
  d: Deps,
  req: ContractRequest<'POST /api/v2/vouchers/:id/pdf-grant'>,
  res: Reply<'POST /api/v2/vouchers/:id/pdf-grant'>,
) {
  await requireRevealRelease(d.account, req, res);
  const id = req.pathArgs.id;
  return { ticket: await d.vouchers.releasePdf(req.apiUser.user_id, id), valid_seconds: TICKET_SEC };
}

async function getVouchersPdf(
  d: Deps,
  req: ContractRequest<'GET /api/v2/vouchers/:id/pdf'>,
  res: Reply<'GET /api/v2/vouchers/:id/pdf'>,
) {
  const id = req.pathArgs.id;
  if (!(await d.vouchers.redeemTicket(req.queryArgs.ticket, req.apiUser.user_id, String(id))))
    failDomain('forbidden', 'pdf_grant_required');
  const pdf = await d.vouchers.voucherPdf(req.apiUser.user_id, id);
  res.type('application/pdf');
  // Without the card number: file names end up in download lists and logs.
  const kind = (req.queryArgs.download ?? false) ? 'attachment' : 'inline';
  res.setHeader('Content-Disposition', `${kind}; filename="gutschein-${id}.pdf"`);
  // A voucher belongs in no shared cache.
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', FOREIGN_FILE_CSP);
  res.end(pdf);
}

// No batch route: at most one fetch every 30s across ALL users, that would hide them.
async function postVouchersBalance(d: Deps, req: ContractRequest<'POST /api/v2/vouchers/:id/balance'>) {
  const id = req.pathArgs.id;
  const r = await d.vouchers.checkBalance(req.apiUser.user_id, id);
  if (r.kind === 'locked') locked(r.reason, r.waitSeconds);
  return {
    voucher: forOuter(r.row),
    displayed: r.displayed,
    // A silently changed currency would be a changed total without a hint.
    currency_changed: r.currencyChanged,
    // The account's switch removed the card at zero: the list must drop it.
    removed: r.removed,
  };
}
