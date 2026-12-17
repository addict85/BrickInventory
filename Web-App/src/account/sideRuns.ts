/** Individual steps instead of one run: a failing step does not hold up the others. */
import { tokensCleanup } from './deviceAuth';
import { reportPendingAddresses, reportInvalidAddresses, cleanOpenRegistrationsOn } from './accounts/accounts';
import { cleanLoginCounterOn } from './credentials/loginLimiter';
import { runDueTakeoversFrom } from './admin/adminActions';
import { cleanupSignInNotices } from './login/signInNotices';
import type { AccountContext } from './context';

type Step = [name: string, run: () => Promise<unknown>];

export function onCleanupSteps(k: AccountContext, tick: 'hourly' | 'daily'): Step[] {
  if (tick === 'hourly')
    return [
      ['expired tokens', () => tokensCleanup(k)],
      ['login counters', () => cleanLoginCounterOn(k)],
      ['admin takeovers', () => runDueTakeoversFrom(k)],
      ['request proof nonces', () => k.devices.cleanupProofNonces()],
    ];
  return [
    ['unconfirmed registrations', () => cleanOpenRegistrationsOn(k)],
    ['admin log', () => k.log.cleanLogOn()],
    ['sign-in notices', () => cleanupSignInNotices(k)],
  ];
}

/** Only hints in the log: which address was meant is known only to the owner. */
export function addressHints(k: AccountContext): Step[] {
  return [
    ['start:addresses', () => reportInvalidAddresses(k)],
    ['start:pending-addresses', () => reportPendingAddresses(k)],
  ];
}
