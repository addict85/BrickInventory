/** Query budget per request (QUERY_BUDGET=1, on in tests): the response names how many statements the
 * database layer sent for it, so a test sees an endpoint whose query count grows with its rows (N+1). */
import type { Request, Response, NextFunction } from 'express';
import { withQueryTally } from '../infra/accountContext';
import type { AppConfig } from '../infra/config';

const QUERY_COUNT_HEADER = 'X-Query-Count';

export function queryTally(config: Pick<AppConfig, 'queryBudget'>) {
  if (!config.queryBudget) return null;
  return (_req: Request, res: Response, next: NextFunction): void => {
    const tally = { n: 0 };
    const writeHead = res.writeHead.bind(res) as (...a: unknown[]) => Response;
    // The count as of the moment the head goes out: everything the handler asked for before answering.
    res.writeHead = ((...a: unknown[]) => {
      if (!res.headersSent) res.setHeader(QUERY_COUNT_HEADER, String(tally.n));
      return writeHead(...a);
    }) as typeof res.writeHead;
    withQueryTally(tally, next);
  };
}
