// Storage locations are managed rarely: the page loads with its part on the first visit. storage-locations.js
// imports this first, so its fields exist when it runs.
import locations from '../../../../views/locations/locations.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-locations', locations);
