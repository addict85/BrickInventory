// expect: ui-state-writers
import { store } from '../core/state-store.js';
export const write = () => (store.value = 2);
