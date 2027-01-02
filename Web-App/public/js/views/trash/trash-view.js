// The trash page's part: its markup, then the hook that fills it. The rows' code (components/trash.js)
// stays in the start bundle, since every deletion offers its undo through it.
import './markup.js';
import { loadTrash, wireTrashSearch } from '../../components/trash.js';
import { registerView } from '../../core/view-hooks.js';

wireTrashSearch();
registerView('trash', { open: () => loadTrash() });
