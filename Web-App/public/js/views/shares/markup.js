// The shares page comes with its part: few accounts invite guests, so the page does not carry it.
// shares-entry.js imports this first, so shares.js finds its fields.
import shares from '../../../../views/shares/shares.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-shares', shares);
