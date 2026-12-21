// The trash is opened rarely: the page loads with its part (trash-view.js imports this first). Its rows
// come from components/trash.js, which deletions elsewhere need at once.
import trash from '../../../../views/trash/trash.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-trash', trash);
