// The message at a field: placed beside it, in its grid cell or on a line of its own, and linked to it for screen readers.

import { byId } from './dom.js';

/** Does an element lay out its children side by side (flex row or grid)? @param {Element} el */
function sideBySide(el) {
  const s = getComputedStyle(el);
  return /grid$/.test(s.display) || (/flex$/.test(s.display) && !s.flexDirection.startsWith('column'));
}

/**
 * The siblings that state with `kind` on the same line of its flex row (without messages). On the phone
 * the same rows wrap below each other; then the field stands alone.
 * @param {Element} kind
 */
function linesNeighbors(kind) {
  const a = kind.getBoundingClientRect();
  return [...(kind.parentElement?.children ?? [])].filter(x => {
    if (x === kind || x.classList.contains('field-error')) return false;
    const b = x.getBoundingClientRect();
    return b.height > 0 && b.top < a.bottom - 1 && a.top < b.bottom - 1;
  });
}

/** A cell in a grid of field groups that all state top-aligned on their line? @param {Element} cell */
function fieldCell(cell) {
  const grid = cell.parentElement;
  if (!grid || !/grid$/.test(getComputedStyle(grid).display)) return false;
  const top = (/** @type {Element} */ x) => {
    const s = getComputedStyle(x);
    const situation =
      s.alignSelf === 'auto' || s.alignSelf === 'normal' ? getComputedStyle(grid).alignItems : s.alignSelf;
    return ['normal', 'stretch', 'start', 'flex-start', 'self-start'].includes(situation);
  };
  return [cell, ...linesNeighbors(cell)].every(x => x.classList.contains('fg') && top(x));
}

/**
 * Below the form row, not inside it, where it would push the neighbours out of line.
 * @param {HTMLElement} field @param {HTMLElement} message
 */
function errorPlace(field, message) {
  /** @type {Element} */
  let anchor = field.closest('.price-with-currency, .secret-field') ?? field;
  let group = anchor.parentElement?.closest('.fg') ?? null;
  if (group && !group.contains(anchor)) group = null;
  // In a grid the field group is the cell, so the message stays in its column; top aligned only next to fields.
  if (group && fieldCell(group)) {
    if (anchor.nextElementSibling !== message) anchor.insertAdjacentElement('afterend', message);
    return;
  }
  anchor = lineEnd(group ?? anchor, anchor);
  if (anchor.nextElementSibling !== message) anchor.insertAdjacentElement('afterend', message);
}

/** Out of rows that sit side by side; in a wrapping row or grid the message gets its own line behind
 * the last neighbour.
 * @param {Element} start @param {Element} anchor */
function lineEnd(start, anchor) {
  let kind = start;
  let end = anchor;
  while (kind.parentElement && sideBySide(kind.parentElement)) {
    const neighbors = linesNeighbors(kind);
    if (!neighbors.length) break;
    const s = getComputedStyle(kind.parentElement);
    if (/grid$/.test(s.display) || s.flexWrap !== 'nowrap')
      return [kind, ...neighbors].reduce((x, y) => (x.compareDocumentPosition(y) & 4 ? y : x));
    kind = kind.parentElement;
    end = kind;
  }
  return end;
}

/**
 * An error message directly at the field (empty text clears it). Screen readers hear it via role="alert" and
 * find it via aria-describedby.
 * @param {string} id
 * @param {string} text
 * @param {{ focus?: boolean }} [o] focus: false when the user is already on the way to another field
 */
export function fieldError(id, text, o = {}) {
  const field = byId(id);
  if (!field) return;
  const el = byId(id + '-error') ?? newFieldError(id, field);
  // An empty message goes into the document too: otherwise every call would create a new one, including a listener.
  if ((text || !el.isConnected) && !el.closest('tr.field-error-row')) errorPlace(field, el);
  el.textContent = text || '';
  el.hidden = !text;
  const errorRow = el.closest('tr.field-error-row');
  if (errorRow instanceof HTMLElement) errorRow.hidden = !text;
  linkError(field, el.id, !!text);
  if (text && o.focus !== false) field.focus();
}

/** @param {string} id @param {HTMLElement} field */
function newFieldError(id, field) {
  const el = document.createElement('div');
  el.id = id + '-error';
  el.className = 'field-error';
  el.setAttribute('role', 'alert');
  // In the table a row of its own (in the cell it pushed columns out of view).
  const row = field.closest('td')?.parentElement;
  if (row instanceof HTMLTableRowElement) {
    const tr = document.createElement('tr');
    tr.className = 'field-error-row';
    const td = document.createElement('td');
    td.colSpan = row.cells.length;
    td.append(el);
    tr.append(td);
    row.insertAdjacentElement('afterend', tr);
  }
  field.addEventListener('input', () => fieldError(id, ''));
  return el;
}

/** Add and remove the own identifier: an existing hint (password rule) stays linked.
 * @param {HTMLElement} field @param {string} errorId @param {boolean} invalid */
function linkError(field, errorId, invalid) {
  const ids = new Set((field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  if (invalid) {
    ids.add(errorId);
    field.setAttribute('aria-invalid', 'true');
  } else {
    ids.delete(errorId);
    field.removeAttribute('aria-invalid');
  }
  if (ids.size) field.setAttribute('aria-describedby', [...ids].join(' '));
  else field.removeAttribute('aria-describedby');
}
