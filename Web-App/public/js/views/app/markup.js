// Pairing an app happens once per device: the page loads with its part on the first visit. pairing.js
// imports this first, so its fields exist when it runs.
import app from '../../../../views/app/app.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-app', app);
