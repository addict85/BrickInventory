// Entry of the app part (main.js loads it after a login): the shell, navigation, router and the building
// blocks the views share. A view's own page and code follow with its first opening (*-entry.js).

// Building blocks
import './generic/dom.js';
import './generic/format.js';
import './generic/currencies.js';
import './components/set-suggest.js';
import './components/manual-items.js';
import './components/brick-colors.js';
import './components/set-commands.js';
import './components/build-list-state.js';
import './components/missing-saves.js';
import './components/app-shell.js';
import './generic/lightbox.js';
import './generic/qr-loader.js';
import './components/set-instructions.js';
import './components/manual-acquisitions.js';
import './components/wanted-list.js';
import './generic/import-stream.js';
import './generic/progress-steps.js';
import './generic/menus.js';
import './components/set-quantity.js';
import './components/price-alert-field.js';
import './generic/zoom-gestures.js';
import './generic/messages.js';
import './generic/connection.js';
import './generic/api.js';
import './generic/images.js';
import './generic/form.js';
import './components/account.js';
import './generic/dialogs.js';
import './components/progress.js';
import './components/job-names.js';
import './components/text-parts.js';
import './components/components.js';
import './generic/confirm-prompt.js';
import './generic/crosshair.js';
import './generic/time-axis.js';
import './generic/chart-axes.js';
import './components/charts.js';
import './components/detail-fields.js';
import './components/account-locations.js';

// What every view reaches without opening one: the shell, the set CSV import (header and import menus),
// accesses (menu and pairing), the purchase dialogs and the pdf viewer.
import './views/data/set-csv-import.js';
import './views/app/accesses.js';
import './generic/error-capture.js';
import './views/shell/mobile.js';
import './views/shell/to-top.js';
import './generic/pdfviewer.js';
import './components/purchase-price-display.js';
import './components/entry-state.js';
import './components/purchase-dialogs.js';
import './components/account-filter.js';
import './generic/scrollbar.js';
import './components/trash.js';
import './components/deletion.js';
import './generic/route-address.js';
import './generic/router.js';
import './views/shell/navigation.js';
import './views/shell/view-filters.js';
