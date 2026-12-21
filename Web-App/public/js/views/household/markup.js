// Linking a household happens once: the page loads with its part on the first visit. household.js imports
// this first, so its fields exist when it runs.
import household from '../../../../views/household/household.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-household', household);
