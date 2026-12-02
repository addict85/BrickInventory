// expect: no-circular
import { b } from './cycleB';
export const a = () => b;
