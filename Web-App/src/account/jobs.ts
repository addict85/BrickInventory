/** Files of a deleted account that were left behind on deletion: the job tries again. New-device
 * notices go out from the jobs service, which the web process cannot stop (migration 0151). */
import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import { deleteAccountFiles } from './accounts/removeAccount';
import { sendSignInNotices } from './login/signInNotices';
import type { AccountContext } from './context';

const AccountFiles = z.object({ user_id: z.number().int().positive() });
const EMPTY = z.object({});

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    account_files: typeof AccountFiles;
    sign_in_notices: typeof EMPTY;
  }
}

export function accountJobKinds(k: AccountContext): JobKindRegistration[] {
  return [
    jobKind({ kind: 'account_files', payload: AccountFiles, run: n => deleteAccountFiles(n.user_id) }),
    jobKind({
      kind: 'sign_in_notices',
      payload: EMPTY,
      run: async () => {
        await sendSignInNotices(k);
      },
      exclusive: true,
      crossAccount: 'new-device notices of all accounts',
      schedule: { minutes: { preset: 2 } },
      forgetWhenDone: true,
    }),
  ];
}
