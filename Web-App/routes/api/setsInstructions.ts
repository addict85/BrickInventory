/** Instructions of a set: reload, upload, delete. */
import type express from 'express';
import { pathParam } from '../../src/http/httpResponse';
import { failDomain, notFound } from '../../src/infra/errorTexts';
import { accessGuards, accountGate, bookedUpload, signedInUserId, isAdmin, approved } from '../../src/account/http';
import { privateFolder, privateReceive, checkReceivedFile } from '../../src/http/fileUpload';
import { INSTRUCTION_ROOT } from '../../src/sets';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';

type Deps = Pick<Services, 'account' | 'login' | 'accesses' | 'sets' | 'instructions' | 'config'>;

const MAX_BYTES = 50 * 1024 * 1024;

/** Ownership BEFORE writing, otherwise up to 50 MB would sit on the disk for a foreign set. */
const ownSet = (d: Deps) => async (req: express.Request, _res: express.Response, next: express.NextFunction) => {
  if (!(await d.sets.setBelongsAccount(signedInUserId(req), pathParam(req, 'setNumber')))) notFound();
  next();
};

export function buildSetsInstructionsRouter(d: Deps) {
  const router = contractRouter('/api/v2', accessGuards(d));

  router.endpoint('POST /api/v2/sets/:setNumber/instructions', async (req, res) => {
    // The administrator deletes shared instructions: the same step guard as every administrator route.
    const admin = isAdmin(req);
    if (admin && !(await approved(d, req, res, 'admin'))) return;
    const { instructions, job } = await d.sets.reloadInstructions(req.apiUser.user_id, req.pathArgs.setNumber, admin);
    res.status(202);
    return { instructions, count: instructions.length, job_id: job };
  });

  router.endpoint('GET /api/v2/sets/:setNumber/instructions/fetch', async req => {
    return { state: await d.instructions.instructionFetchState(req.pathArgs.setNumber) };
  });

  const uploadInstr = privateReceive({
    folder: req => privateFolder(INSTRUCTION_ROOT, String(signedInUserId(req))),
    prefix: req => pathParam(req, 'setNumber'),
    types: { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' },
    maxBytes: MAX_BYTES,
  });

  router.endpoint(
    'POST /api/v2/sets/:setNumber/instructions/upload',
    accountGate('upload'),
    ownSet(d),
    bookedUpload(MAX_BYTES, d.config, d.sets.uploads),
    uploadInstr.single('file'),
    async req => {
      if (!req.file) failDomain('invalid', 'no_file');
      const uid = signedInUserId(req),
        sn = req.pathArgs.setNumber;
      await checkReceivedFile(INSTRUCTION_ROOT, req.file.path, req.file.mimetype, d.config, d.sets.uploads, uid);
      const desc = (req.input.description || req.file.originalname).substring(0, 200);
      const relPath = `/data/uploads/${uid}/${req.file.filename}`;
      await d.sets.uploads.rememberInstruction(uid, sn, relPath, desc, req.file.size);
      return { instruction: { url: relPath, description: desc, local_path: relPath } };
    },
  );

  router.endpoint('DELETE /api/v2/sets/:setNumber/instructions/:id', async req => {
    await d.sets.deleteInstruction(signedInUserId(req), req.pathArgs.id);
    return {};
  });
  return router;
}
