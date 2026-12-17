/** First import of server.ts: one message per bad variable instead of a stack trace from some module. */
import { checkConfigOnStart, config } from '../src/infra/config';

checkConfigOnStart();

export { config };
