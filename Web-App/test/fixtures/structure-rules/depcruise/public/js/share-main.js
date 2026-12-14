// expect: ui-share-page-no-app-view
import { name } from './components/job-names.js';
// The guest's own view is the one view the share page may load.
export const guest = name;
export const view = () => import('./views/guest/guest.js');
