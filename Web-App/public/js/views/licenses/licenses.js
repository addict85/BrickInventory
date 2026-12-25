// Its own part (main.js): the third-party licenses of what the web app ships. The build writes the list
// (scripts/checks/check-licenses.js); most sessions never open it, so it loads on first use.
import './markup.js';
import { registerActions } from '../../core/registry.js';
import { viewState } from '../../core/view-state.js';
import { tText } from '../../../i18n.js';
import { staticJson } from '../../generic/api-raw.js';
import { byId } from '../../generic/dom.js';
import { closeMenu } from '../../generic/menus.js';

/** @typedef {{ name: string, version: string, license: string, homepage?: string }} LicenseEntry */

const licensesState = viewState(() => ({ shown: false }));

/** Text nodes only: names and pages come from package.json files, never as markup. @param {LicenseEntry} e */
function row(e) {
  const li = document.createElement('li');
  const name = document.createElement('strong');
  name.textContent = e.version ? `${e.name} ${e.version}` : e.name;
  li.append(name, ` — ${e.license}`);
  if (e.homepage && /^https:\/\//.test(e.homepage)) {
    const a = document.createElement('a');
    a.href = e.homepage;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = new URL(e.homepage).host;
    li.append(' · ', a);
  }
  return li;
}

async function openLicenses() {
  closeMenu();
  byId('licenses-modal')?.classList.add('open');
  if (licensesState.shown) return;
  const status = byId('lic-status');
  if (status) status.textContent = tText('licenses.loading');
  try {
    const entries = /** @type {LicenseEntry[]} */ (await staticJson('/third-party-licenses.json'));
    byId('lic-list')?.replaceChildren(...entries.map(row));
    if (status) status.textContent = tText('licenses.count', { n: entries.length });
    licensesState.shown = true;
  } catch {
    if (status) status.textContent = tText('licenses.error');
  }
}

function closeLicenses() {
  byId('licenses-modal')?.classList.remove('open');
}

registerActions({ openLicenses, closeLicenses });
