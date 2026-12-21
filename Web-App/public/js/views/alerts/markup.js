// Price alerts are set up by few accounts: the page loads with its part on the first visit, not with
// every page. alerts.js imports this first, so its fields exist when it runs.
import alerts from '../../../../views/alerts/alerts.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-alerts', alerts);
