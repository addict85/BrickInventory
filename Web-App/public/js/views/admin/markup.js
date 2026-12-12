// The administration's markup that the page does not carry: the monitor tab and the password
// dialog of the user management. admin-entry.js imports this first, so the part's modules find it.
import monitor from '../../../../views/admin/monitor.html';
import password from '../../../../views/admin/password.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-monitor', monitor);
mountTemplate('pw-modal', password);
