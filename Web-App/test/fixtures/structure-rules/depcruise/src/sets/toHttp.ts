// expect: http-side-only-from-outside
// Through the HTTP side's index.ts: area-only-via-index lets it pass, the service rule does not.
import { handler } from '../catalog/http/index';
export const x = handler;
