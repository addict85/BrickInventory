// Entry of the admin part (on-demand.js). markup.js first, for its templates; user-management.js before
// server-admin.js, which asks it for the account list.
import './views/admin/markup.js';
import './views/admin/user-management.js';
import './views/admin/server-admin.js';
import './views/admin/admin.js';
import './views/admin/config-transfer.js';
