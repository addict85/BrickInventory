import { changesCursorOf } from '../infra/changeCursor';
import type { PartsContext } from './context';

export { parsedChangesCursor as parsedCursor } from '../infra/changeCursor';

/** Where GET /parts/changes continues for [uids]; taken before the list is read (changeHorizon). */
export async function changesCursor(k: PartsContext, uids: number[]): Promise<string> {
  return changesCursorOf(await k.partsList.changeHorizon(), uids);
}
