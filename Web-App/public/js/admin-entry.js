// Entry of the administration part (on-demand.js): loaded when an administrator first opens the
// settings or the monitor. markup.js first, so its templates are in place; user-management.js before
// server-admin.js, which asks it for the account list as soon as it applies the settings.
import './views/admin/markup.js';
import './views/admin/user-management.js';
import './views/admin/server-admin.js';
import './views/admin/admin.js';
import './views/admin/config-transfer.js';
