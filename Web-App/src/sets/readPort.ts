/** The sets' published read port: own instructions and renumbered set numbers, read by the
 * inventory (injected, it sits below) and by the wanted list and catalog search. */
import { onAccounts, type AccountFilter } from '../../db/accounts';
import { LIKE_ESCAPE } from '../../db/likeSearch';

const only = (accounts?: AccountFilter) => (accounts ? ` WHERE ${onAccounts('user_id', accounts)}` : '');

/** Own instructions: user_id, set_number. */
export const instructions = (accounts?: AccountFilter) =>
  `(SELECT user_id, set_number FROM instructions${only(accounts)})`;

/** The whole rows, for the trash entry of a deleted set (src/inventory/repository/trash.ts). */
export const instructionsTable = () => 'instructions';

/** The number a set was renumbered from (migration 0145) finds it too; `param` holds a containsPattern. */
export function aliasMatches(setNumberColumn: string, param: string): string {
  return `EXISTS (SELECT 1 FROM set_aliases sa WHERE sa.set_number = ${setNumberColumn}
                     AND sa.alias ILIKE ${param}${LIKE_ESCAPE})`;
}
