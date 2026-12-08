// Entry of the administration part (on-demand.js): loaded when an administrator first opens the
// settings or the monitor. user-management.js first: server-admin.js asks it for the account list
// as soon as it applies the settings.
import './user-management.js';
import './server-admin.js';
import './admin.js';
import './config-transfer.js';
