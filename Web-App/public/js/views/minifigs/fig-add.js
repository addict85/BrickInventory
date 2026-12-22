// Capture a minifigure by hand: the form in the minifigs tab and the CSV import with its template.
// The tab reloads on 'figsChanged'.
import { registerActions } from '../../core/registry.js';
import { closeCapture, registerCapture } from '../../components/components.js';
import { uploadCsv } from '../../components/csv-upload.js';
import { t, tRaw } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { G, setTone } from '../../generic/dom.js';
import { amountFromField, quantityFromField, purchaseDateValid } from '../../generic/form.js';
import { toast } from '../../generic/messages.js';
import { emptyLocationField, selectedOwner, selectedStorage } from '../../components/account-locations.js';
import { csvImportStatus, priceOriginHint } from '../../components/manual-items.js';
import { emit, subscribe } from '../../core/events.js';
import { mountView } from '../../generic/templates.js';
import addFigTemplate from '../../../../views/minifigs/add-fig.html';

registerCapture('fig', () => mountView(addFigTemplate));
// The dialog joins the page with its first opening; its controls are bound then.
subscribe('templateMounted', id => {
  if (id === 'add-fig-modal') G('btn-add-fig')?.addEventListener('click', addFromDialog);
});

async function addFromDialog() {
  const num = G('af-num-inline')?.value.trim();
  const res = G('af-inline-result');
  if (!num) {
    setTone(res, 'error');
    res.textContent = tRaw('figs.number_required');
    return;
  }
  const price = amountFromField('af-price-inline');
  const dateOk = purchaseDateValid('af-date');
  const quantity = quantityFromField('af-qty-inline');
  if (!price.ok || !quantity.ok || !dateOk) return;
  const btn = G('btn-add-fig');
  btn.disabled = true;
  btn.textContent = '…';
  setTone(res, 'mut');
  res.textContent = tRaw('adding.progress');
  const d = await api('POST', '/v2/minifigs', {
    fig_number: num,
    bl_fig_number: G('af-blnum-inline')?.value.trim() || null,
    quantity: quantity.value,
    unit_price: price.value,
    condition: G('af-condition')?.value || 'N',
    acquired_at: G('af-date')?.value || null,
    owner_user_id: selectedOwner('af-owner'),
    storage: selectedStorage('af-storage'),
  });
  btn.disabled = false;
  btn.textContent = tRaw('gallery.add.submit');
  if (d.success) {
    const hintF = priceOriginHint(d.price_from_condition);
    setTone(res, 'ok');
    res.textContent =
      `${d.fig_number} ${d.action === 'added' ? t('common.added') : t('common.updated')}` +
      (hintF ? ` — ${hintF}` : '');
    // The dialog closes; the result including the price hint comes as a message.
    closeCapture('fig');
    toast(res.textContent.replace(/^\u2705\s*/, ''), 'success');
    G('af-num-inline').value = '';
    G('af-blnum-inline').value = '';
    G('af-qty-inline').value = '1';
    G('af-price-inline').value = '';
    G('af-date').value = '';
    emptyLocationField('af-storage');
    emit('figsChanged');
    // With a hint leave it standing longer: three seconds are enough for a check mark, not for a sentence one
    // is supposed to read.
    setTimeout(
      () => {
        res.textContent = '';
      },
      hintF ? 9000 : 3000,
    );
  } else {
    setTone(res, 'error');
    res.textContent = d.error || tRaw('settings.error');
  }
}

async function importFigsCsv() {
  const d = await uploadCsv({
    field: 'fig-csv-file',
    path: '/v2/minifigs/import/csv',
    show: l => csvImportStatus('fig-csv-status', l ? 'running' : 'hide', tRaw('import.running')),
    after: () => emit('figsChanged'),
  });
  if (d) emit('figsChanged');
}

G('btn-fig-csv-template').onclick = e => {
  e.preventDefault();
  const csv =
    'fig_number,bl_fig_number,quantity,unit_price,condition,acquired_at\nfig-007357,sw0001,1,12.50,N,2024-01-15\nfig-009314,,2,,U,\n';
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
  a.download = 'minifigs-template.csv';
  a.click();
};

registerActions({ importFigsCsv });
