// For both apps: cookie and token. The work lives in src/vouchers/service.ts.
import multer from 'multer';
import { FORM_LIMITS } from '../../src/http/fileUpload';
import { FOREIGN_FILE_CSP } from '../../src/http/serveFile';
import { DomainError, fileError, type ErrorCode, failDomain } from '../../src/infra/errorTexts';
import { GAP_SEC, TICKET_SEC, readAs, masked, type VoucherRow } from '../../src/vouchers';
import { accessGuards, accountGate, bookedUpload, requireRevealApproval } from '../../src/account/http';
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
        : ['balance_interval', { seconds: GAP_SEC, wait: waitSeconds }];
  throw new DomainError('too_many', code, vars, { reason, waitSeconds });
}

type Deps = Pick<
  Services,
  'account' | 'login' | 'accesses' | 'vouchers' | 'sets' | 'externalSources' | 'config' | 'clock'
>;

export function buildVouchersRouter(d: Deps) {
  const router = contractRouter('/api/v2', accessGuards(d));

  // 2 MB leaves room for a bundle PDF; more would only keep pdf-lib longer in memory.
  const PDF_MAX_BYTES = 2 * 1024 * 1024;
  /** PDF only: only text is read out, a photo the server could not read anyway. */
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { ...FORM_LIMITS, fileSize: PDF_MAX_BYTES },
    fileFilter: (_req, file, cb) => {
      // Literal comparison: no inherited table value to be fooled by.
      if (file.mimetype === 'application/pdf') cb(null, true);
      else cb(fileError('unsupported_type', 'pdf_only'));
    },
  });
  router.endpoint('GET /api/v2/vouchers', req => getVouchers(d, req));
  router.endpoint('POST /api/v2/vouchers', req => postVouchers(d, req));
  router.endpoint(
    'POST /api/v2/vouchers/pdf',
    accountGate('voucherPdf'),
    // The PDF lands under vouchers/ after reading: booked until the response is done.
    bookedUpload(PDF_MAX_BYTES, d.config, d.sets.uploads),
    upload.single('file'),
    req => postVouchersPdf(d, req),
  );

  // The batch paths BEFORE the :id paths: otherwise `:id` would catch the word "export".
  router.endpoint('POST /api/v2/vouchers/export/pdf-grant', (req, res) => postVouchersExportPdfGrant(d, req, res));
  router.endpoint('GET /api/v2/vouchers/export/pdf', accountGate('voucherExport'), (req, res) =>
    getVouchersExportPdf(d, req, res),
  );
  router.endpoint('PUT /api/v2/vouchers/:id', req => putVouchers(d, req));
  router.endpoint('DELETE /api/v2/vouchers/:id', req => deleteVouchers(d, req));
  router.endpoint('POST /api/v2/vouchers/:id/restore', req => postVouchersRestore(d, req));
  router.endpoint('POST /api/v2/vouchers/:id/plaintext', (req, res) => postVouchersPlaintext(d, req, res));
  router.endpoint('POST /api/v2/vouchers/:id/pdf-grant', (req, res) => postVouchersPdfGrant(d, req, res));
  router.endpoint('GET /api/v2/vouchers/:id/pdf', (req, res) => getVouchersPdf(d, req, res));
  router.endpoint('POST /api/v2/vouchers/:id/balance', req => postVouchersBalance(d, req));
  return router;
}

async function getVouchers(d: Deps, req: ContractRequest<'GET /api/v2/vouchers'>) {
  const { entries, ...page } = pageFrom(await d.vouchers.voucherList(req.apiUser.user_id), req.queryArgs);
  const balance_lookup_off = !(await d.externalSources.balanceLookupOn());
  return { vouchers: entries.map(forOuter), balance_lookup_off, ...page };
}

async function postVouchers(d: Deps, req: ContractRequest<'POST /api/v2/vouchers'>) {
  return { voucher: forOuter(await d.vouchers.createVoucher(req.apiUser.user_id, req.input)) };
}

async function postVouchersPdf(d: Deps, req: ContractRequest<'POST /api/v2/vouchers/pdf'>) {
  if (!req.file) failDomain('invalid', 'no_file');
  const r = await d.vouchers.voucherFromPdf(req.apiUser.user_id, req.file.buffer, req.input);
  // Its own block so the frontend can tell from one field which case happened.
  if (r.kind === 'batch') return { multiple: r.report };
  return { voucher: forOuter(r.row), parsed: readAs(r.parsed) };
}

// Showing or deleting a voucher needs only the login, as the owner decided; an app token
// still needs the device key's approval (`step` in the contract).
async function postVouchersExportPdfGrant(
  d: Deps,
  req: ContractRequest<'POST /api/v2/vouchers/export/pdf-grant'>,
  res: Reply<'POST /api/v2/vouchers/export/pdf-grant'>,
) {
  await requireRevealApproval(d, req, res);
  return { ticket: await d.vouchers.releasePdf(req.apiUser.user_id, null), valid_seconds: TICKET_SEC };
}

/** What a header may say about an export: proxies write headers into logs and cut them at a few kilobytes, so ids
 * instead of card numbers (the page knows the numbers) and at most 50 of them, whatever the account holds. */
function exportFindings(results: Awaited<ReturnType<Deps['vouchers']['exportVouchers']>>['results']) {
  const open = results.filter(r => r.kind === 'unveraendert' && r.reason);
  return { total: results.length, open: open.length, ids: open.slice(0, 50).map(r => r.id) };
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
  const day = d.clock.date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="brickinventory-gutscheine-${day}.pdf"`);
  res.setHeader('X-Voucher-Findings', JSON.stringify(exportFindings(results)));
  res.setHeader('Access-Control-Expose-Headers', 'X-Voucher-Findings');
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
  await requireRevealApproval(d, req, res);
  const id = req.pathArgs.id;
  const row = await d.vouchers.voucherPlaintext(req.apiUser.user_id, id);
  return { id: row.id, number: row.number, pin: row.pin };
}

async function postVouchersPdfGrant(
  d: Deps,
  req: ContractRequest<'POST /api/v2/vouchers/:id/pdf-grant'>,
  res: Reply<'POST /api/v2/vouchers/:id/pdf-grant'>,
) {
  await requireRevealApproval(d, req, res);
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
