// Entry point of the bundle and the explicit load order: core, generic, components, views (layers in
// scripts/build-frontend.js). Every file under js/ is listed here, because the bundle script checks completeness at the
// entry point. The import graph is cycle-free (.dependency-cruiser.cjs).

// Kern
import './styles.js';
import './escaping.js';
import './events.js';
import './view-hooks.js';
import './view-state.js';
import './targets.js';
import './state.js';
import './load-guard.js';
import './storage.js';
import '../i18n.js';

// Building blocks
import './dom.js';
import './format.js';
import './currencies.js';
import './set-suggest.js';
import './manual-items.js';
import './brick-colors.js';
import './set-commands.js';
import './voucher-list.js';
import './build-list-state.js';
import './login-panels.js';
import './app-shell.js';
import './catalog-card.js';
import './catalog-pages.js';
import './parts-filter.js';
import './parts-cards.js';
import './finance-rows.js';
import './lightbox.js';
import './qr-loader.js';
import './set-instructions.js';
import './manual-acquisitions.js';
import './wanted-list.js';
import './import-stream.js';
import './progress-steps.js';

import './wanted-xml-table.js';
import './fig-cards.js';
import './menus.js';
import './set-cards.js';
import './set-quantity.js';
import './price-alert-field.js';
import './zoom-gestures.js';
import './messages.js';
import './connection.js';
import './api.js';
import './images.js';
import './form.js';
import './account.js';
import './dialogs.js';
import './progress.js';
import './job-names.js';
import './text-parts.js';

import './components.js';
import './confirm-prompt.js';
import './crosshair.js';
import './time-axis.js';
import './chart-axes.js';
import './charts.js';
import './portfolio-chart.js';

// Views
import './detail-fields.js';
import './account-locations.js';
import './sets-table.js';
import './metrics.js';
import './collection.js';
import './set-add.js';
import './barcode-scan.js';
import './set-csv-import.js';
import './parts.js';
import './part-add.js';
import './value-curve.js';
import './finances.js';
import './finance-metrics.js';
import './settings.js';
import './accesses.js';
import './household.js';
import './shares.js';
import './alerts.js';
import './storage-locations.js';
import './minifigs.js';
import './fig-add.js';
import './set-detail.js';
import './error-capture.js';
import './build-list.js';
import './build-list-export.js';
import './catalog.js';
import './catalog-detail.js';
import './mobile.js';
import './to-top.js';
import './actions.js';
import './pdfviewer.js';
import './purchase-price-display.js';
import './entry-state.js';
import './purchase-dialogs.js';
import './manual-detail.js';
import './set-parts.js';
import './account-filter.js';
import './scrollbar.js';
import './wanted.js';
import './wanted-detail.js';
import './vouchers.js';
import './voucher-files.js';
import './balance.js';
import './wanted-xml.js';
import './bricklink-xml.js';
import './trash.js';
import './deletion.js';
import './second-factor.js';
import './passkeys.js';
import './router.js';
import './navigation.js';
import './view-filters.js';
import './start-box.js';
import './mail-link.js';
import './session.js';

import { registerPart } from './on-demand.js';
import { startApp } from './session.js';

// Parts only some sessions open: each import() becomes its own chunk (on-demand.js).
registerPart('admin', () => import('./admin-entry.js'), ['settings', 'monitor']);
registerPart('setup', () => import('./setup-entry.js'));
registerPart('barcode', () => import('./barcode-reader.js'));

// Startup happens only after all modules have been evaluated.
startApp();
