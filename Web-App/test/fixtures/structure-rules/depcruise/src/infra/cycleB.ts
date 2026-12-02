// expect:
// The cycle is reported once, from cycleA.ts.
import { a } from './cycleA';
export const b = () => a;
