// The vouchers tab comes with its part: only accounts that keep gift cards open it.
// vouchers-entry.js imports this first, so the part's modules find their fields.
import vouchers from '../../../../views/vouchers/vouchers.html';
import { mountTemplate } from '../../generic/templates.js';

mountTemplate('tab-vouchers', vouchers);
