// The administration's markup that the page does not carry: the settings and monitor tabs and the
// password dialog of the user management. admin-entry.js imports this first, so the part's modules
// find it.
import monitor from '../../../../views/admin/monitor.html';
import password from '../../../../views/admin/password.html';
import settings from '../../../../views/admin/settings.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-settings', settings);
mountTemplate('tab-monitor', monitor);
mountTemplate('pw-modal', password);
