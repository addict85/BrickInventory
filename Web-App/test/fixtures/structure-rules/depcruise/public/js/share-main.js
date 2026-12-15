// expect: ui-share-page-no-app-view
import { name } from './components/job-names.js';
// The guest's viewer is the one chunk the share page may load.
export const guest = name;
export const view = () => import('./guest-app.js');
