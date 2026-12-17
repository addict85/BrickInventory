// Admin markup the page does not carry; admin-entry.js imports this first.
import monitor from '../../../../views/admin/monitor.html';
import password from '../../../../views/admin/password.html';
import settings from '../../../../views/admin/settings.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-settings', settings);
mountTemplate('tab-monitor', monitor);
mountTemplate('pw-modal', password);
