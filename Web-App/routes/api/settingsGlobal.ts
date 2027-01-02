/** Global settings, import and export, setup, source and SMTP test; attached by settings.ts. */
import multer from 'multer';
import { FORM_LIMITS } from '../../src/http/fileUpload';
import {
  accessGuards,
  accountGate,
  isAdmin,
  userName,
  approved,
  asAdmin,
  requireAdminStepUp,
  stepUpNotNeeded,
} from '../../src/account/http';
import { hasGlobalValues } from '../../src/management';
import { failDomain, DomainError, responseLanguage } from '../../src/infra/errorTexts';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';
import { log } from '../../src/infra/log';

export function buildSettingsGlobalRouter(
  d: Pick<
    Services,
    'settings' | 'account' | 'login' | 'accesses' | 'profile' | 'management' | 'instanceSetup' | 'clock'
  >,
) {
  const router = contractRouter('/api/v2', accessGuards(d));

  router.endpoint('POST /api/v2/settings', async (req, res) => {
    const uid = req.apiUser.user_id;
    // An administrator's global values need the device approval (app) and a fresh proof; personal values do not.
    const admin = isAdmin(req) && hasGlobalValues(req.input);
    if (admin && !(await approved(d, req, res, 'admin'))) return;
    if (admin) await requireAdminStepUp(d, req, res);
    else stepUpNotNeeded(res);
    await d.instanceSetup.saveSettings(req.input, { uid, admin, name: userName(req) ?? '' });
    return {};
  });

  // Via readSettings(), so the masking does not get bypassed by the packaging.
  router.endpoint('GET /api/v2/settings/raw', async req => {
    const uid = req.apiUser.user_id;
    return {
      settings: await d.settings.readSettings(uid, await asAdmin(d, req)),
      effective_condition: await d.settings.userDefaultCondition(uid),
    };
  });

  router.endpoint('GET /api/v2/settings/export', async (req, res) => {
    const admin = await asAdmin(d, req);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="brickinventory-config-${d.clock.date().toISOString().substring(0, 10)}.json"`,
    );
    res.json(await d.management.exportConfig(req.apiUser.user_id, admin, userName(req) ?? null));
  });

  // The gate counts per account and instance-wide: each export holds a pool connection while it writes.
  router.endpoint('GET /api/v2/settings/export/data', accountGate('dataExport'), async (req, res) => {
    const zip = await d.management.dataZip(req.apiUser.user_id);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(zip.size));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="brickinventory-export-${d.clock.date().toISOString().substring(0, 10)}.zip"`,
    );
    await zip.writeTo(res).catch((e: Error) => {
      log.warn('[export-zip] sending ended early', { reason: e.name });
      res.destroy();
    });
  });

  const importUpload = multer({
    storage: multer.memoryStorage(),
    limits: { ...FORM_LIMITS, fileSize: 1024 * 1024 },
  });
  router.endpoint(
    'POST /api/v2/settings/import',
    accountGate('upload'),
    importUpload.single('file'),
    async (req, res) => {
      if (!req.file) failDomain('invalid', 'no_file');
      // As administrator the import writes global values and reschedules the jobs.
      const admin = isAdmin(req);
      if (admin && !(await approved(d, req, res, 'admin'))) return;
      if (admin) await requireAdminStepUp(d, req, res);
      else stepUpNotNeeded(res);
      return await d.management.importConfig(req.apiUser.user_id, admin, req.file.buffer);
    },
  );

  router.endpoint('POST /api/v2/settings/smtp-test', async (req, res) => {
    res.json(await d.instanceSetup.smtpTest(req.apiUser.user_id, req.input.to, responseLanguage(req)));
  });

  router.endpoint('GET /api/v2/settings/setup', req => d.instanceSetup.setupWizard(req.apiUser.user_id));

  router.endpoint('POST /api/v2/settings/setup/complete', async _req => {
    await d.instanceSetup.completeSetup();
    return {};
  });

  // Checks the STORED access with a small request.
  router.endpoint('POST /api/v2/settings/test-source', async req => {
    const refusal = await d.management.checkSource(req.input.source);
    if (!refusal) return {};
    throw new DomainError(
      'invalid',
      refusal.code,
      { source: refusal.source, reason: refusal.reason },
      { details: refusal.reason },
    );
  });

  router.endpoint('POST /api/v2/settings/admin/theme', async req => {
    const theme = req.input.theme;
    await d.profile.setGlobalTheme(theme);
    return { theme };
  });
  return router;
}
