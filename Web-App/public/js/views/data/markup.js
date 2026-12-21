// Import and export are occasional: the page loads with its part on the first visit. data-export.js imports
// this first, so its fields exist when it runs.
import data from '../../../../views/data/data.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-data', data);
