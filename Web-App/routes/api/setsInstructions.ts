/** Instructions of a set: reload, upload, delete. */
import type express from 'express';
import path from 'node:path';
import { pathParam } from '../../src/http/httpResponse';
import { failDomain, notFound } from '../../src/infra/errorTexts';
import { guardFor } from '../../src/account/http/inbox';
import { accountGate } from '../../src/account/http/requestLimits';
import {
  privateFolder,
  privateReceive,
  quotaSufficesFor,
  totalSufficesFor,
  checkReceivedFile,
} from '../../src/http/fileUpload';
import { INSTRUCTION_ROOT } from '../../src/sets';
import { signedInUserId, isAdmin } from '../../src/account/http/login';
import { released } from '../../src/account/http/stepGuard';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';

type Deps = Pick<Services, 'account' | 'login' | 'accesses' | 'sets' | 'config'>;

/** Ownership and quota BEFORE writing, otherwise up to 50 MB would sit on the disk. */
const uploadPrecheck =
  (d: Deps) => async (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    const uid = signedInUserId(req);
    if (!(await d.sets.setBelongsAccount(uid, pathParam(req, 'setNumber')))) notFound();
    const length = Number(req.headers['content-length']) || 0;
    if (!(await quotaSufficesFor(path.join(INSTRUCTION_ROOT, String(uid)), length, d.config)))
      failDomain('too_large', 'upload_quota_full', { mb: d.config.uploadQuotaMb });
    if (!(await totalSufficesFor(length, d.config)))
      failDomain('storage_full', 'upload_total_full', { mb: d.config.uploadTotalMb });
    next();
  };

export function buildSetsInstructionsRouter(d: Deps) {
  const { requireToken } = guardFor(d);
  const router = contractRouter('/api/v2');

  router.endpoint('POST /api/v2/sets/:setNumber/instructions', requireToken, async (req, res) => {
    // The administrator deletes shared instructions: the same step guard as every administrator route.
    const admin = isAdmin(req);
    if (admin && !(await released(d, req, res, 'admin'))) return;
    const { instructions, job } = await d.sets.reloadInstructions(req.apiUser.user_id, req.pathArgs.setNumber, admin);
    res.status(202);
    return { instructions, count: instructions.length, job_id: job };
  });

  router.endpoint('GET /api/v2/sets/:setNumber/instructions/fetch', requireToken, async req => {
    return { state: await d.sets.instructionFetchState(req.pathArgs.setNumber) };
  });

  const uploadInstr = privateReceive({
    folder: req => privateFolder(INSTRUCTION_ROOT, String(signedInUserId(req))),
    prefix: req => pathParam(req, 'setNumber'),
    types: { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' },
    maxBytes: 50 * 1024 * 1024,
  });

  router.endpoint(
    'POST /api/v2/sets/:setNumber/instructions/upload',
    requireToken,
    accountGate('upload'),
    uploadPrecheck(d),
    uploadInstr.single('file'),
    async req => {
      if (!req.file) failDomain('invalid', 'no_file');
      await checkReceivedFile(INSTRUCTION_ROOT, req.file.path, req.file.mimetype, d.config);
      const uid = signedInUserId(req),
        sn = req.pathArgs.setNumber;
      const desc = (req.input.description || req.file.originalname).substring(0, 200);
      const relPath = `/data/uploads/${uid}/${req.file.filename}`;
      await d.sets.rememberInstruction(uid, sn, relPath, desc);
      return { instruction: { url: relPath, description: desc, local_path: relPath } };
    },
  );

  router.endpoint('DELETE /api/v2/sets/:setNumber/instructions/:id', requireToken, async req => {
    await d.sets.deleteInstruction(signedInUserId(req), req.pathArgs.id);
    return {};
  });
  return router;
}
