// The licenses dialog comes with its part; licenses.js imports this first, so its fields exist.
import licenses from '../../../../views/licenses/licenses.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('licenses-modal', licenses);
