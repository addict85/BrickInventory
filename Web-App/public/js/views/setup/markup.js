// The two setup dialogs (status before login, wizard on first start) come with the setup part;
// setup-entry.js imports this first, so setup-status.js and setup.js find them.
import setupStatus from '../../../../views/setup/setup-status.html';
import setup from '../../../../views/setup/setup.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('setup-status-modal', setupStatus);
mountTemplate('setup-modal', setup);
