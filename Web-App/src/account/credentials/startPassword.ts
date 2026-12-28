/** The first admin's random start password is in a file only the service can read, not in the container
 * log: the log is often collected and kept by others. Next to the data key, not in data/: every backup of
 * data/ would otherwise carry a working admin password until its first change. */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, START_PASSWORD_DIR } from '../../infra/appPaths';
import { log } from '../../infra/log';

const NAME = 'admin.txt';

/** @internal only tests read it */
export function startPasswordFile(): string {
  return path.join(START_PASSWORD_DIR, NAME);
}

// compat: start-password-in-data
function legacyStartPasswordFile(): string {
  return path.join(DATA_DIR, 'admin-startpasswort.txt');
}

/** Created new (O_EXCL) and then renamed: rename replaces a prepared symlink
 * instead of following it, and two concurrent first starts do not collide. */
export function writeStartPassword(name: string, password: string): string {
  const file = startPasswordFile();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const fresh = `${file}.${process.pid}.${randomBytes(6).toString('hex')}`;
  fs.writeFileSync(fresh, `${name}\n${password}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(fresh, file);
  return file;
}

/** The app sees the folder read-only (compose.yaml): there the migration step removes the file at the
 * next start, because the account then has no open start password any more. */
export function removeStartPassword(): void {
  for (const file of [startPasswordFile(), legacyStartPasswordFile()]) {
    if (!fs.existsSync(file)) continue;
    try {
      fs.rmSync(file, { force: true });
      log.info(`[start] start password file ${file} deleted: the password was changed.`);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EROFS' && code !== 'EACCES' && code !== 'EPERM') throw e;
      log.info(`[start] start password file ${file} is read-only here; the next start removes it.`);
    }
  }
}

/** An installation from before the move still has the file in data/: it moves once, where the new folder
 * is writable (migration step, npm start); elsewhere it waits for that process. */
export function moveLegacyStartPassword(): void {
  const legacy = legacyStartPasswordFile();
  let content: string;
  try {
    content = fs.readFileSync(legacy, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  const [name = 'admin', password = ''] = content.split('\n');
  try {
    if (!fs.existsSync(startPasswordFile()) && password) writeStartPassword(name, password);
  } catch (e) {
    log.warn(`[start] ${legacy} stays for now: ${startPasswordFile()} is not writable here`, {
      reason: (e as NodeJS.ErrnoException).code ?? 'unknown',
    });
    return;
  }
  fs.rmSync(legacy, { force: true });
  log.info(`[start] start password moved from ${legacy} to ${startPasswordFile()}, out of the data backup.`);
}
