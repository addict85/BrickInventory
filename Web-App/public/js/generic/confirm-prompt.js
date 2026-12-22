// Questions before destructive steps: confirm, choose, and the step-up proof of the four
// account-takeover steps (docs/SECURITY-DESIGN.md). One level above the core, so every view can use them.
import { byId, ico, setHtml } from './dom.js';
import { html } from '../core/escaping.js';
import { tText } from '../../i18n.js';
import { viewState } from '../core/view-state.js';

/**
 * Without `button` the main button is red "delete"; whoever confirms something else names their verb.
 * @param {string} title
 * @param {string} msg
 * @param {string} [icon]
 * @param {Button | null} [button]
 */
export function confirmDelete(title, msg, icon, button = null) {
  return openDialog(title, msg, icon, button).then(r => r !== null);
}

/**
 * Delete with a choice, e.g. which accounts of a household; the first option is preselected.
 * @param {string} title @param {string} msg @param {{ value: string, text: string }[]} choice
 * @returns {Promise<string | null>} the chosen value, null on cancel
 */
export function deleteWithChoice(title, msg, choice) {
  return /** @type {Promise<string | null>} */ (openDialog(title, msg, 'delete', { choice }));
}

/**
 * A choice that is not a delete, e.g. how to settle an edit conflict; the main button is blue.
 * @param {string} title @param {string} msg @param {string} button i18n key of the main button
 * @param {{ value: string, text: string }[]} choice the first option is preselected
 * @returns {Promise<string | null>} the chosen value, null on cancel
 */
export function chooseOne(title, msg, button, choice) {
  return openDialog(title, msg, 'warning', { button, kind: 'btn-primary', choice });
}

/**
 * Main button of the question dialog: text, kind (btn-primary blue, btn-danger red).
 * @typedef {{ button?: string, kind?: string, values?: Record<string, unknown>, choice?: { value: string, text: string }[] }} Button
 */

/** Title, text, button and choice of the dialog; @returns the choice field.
 * @param {string} title @param {string} msg @param {string | undefined} icon @param {Button | null | undefined} button */
function confirmTexts(title, msg, icon, button) {
  byId('cd-title').textContent = title || tText('common.delete_title');
  byId('cd-msg').textContent = msg || tText('common.delete_text');
  setHtml(byId('cd-icon'), ico(icon || 'delete'));
  const btnYes = byId('cd-confirm');
  const danger = (button?.kind || 'btn-danger') === 'btn-danger';
  btnYes.textContent = tText(button?.button || 'confirm.delete_btn', button?.values);
  btnYes.classList.toggle('btn-danger', danger);
  btnYes.classList.toggle('btn-primary', !danger);
  byId('cd-icon').classList.toggle('neutral', !danger);
  const choiceField = byId('cd-choice');
  choiceField.hidden = !button?.choice;
  setHtml(
    choiceField,
    html`${(button?.choice || []).map((w, i) => html`<label class="cd-choice-row"><input type="radio" name="cd-choice" value="${w.value}"${i ? '' : ' checked'}> ${w.text}</label>`)}`,
  );
  return choiceField;
}

/**
 * @param {string} title
 * @param {string} msg
 * @param {string | undefined} icon
 * @param {Button | null} [button]
 * @returns {Promise<string | null>} the choice ('' without one), null on cancel
 */
function openDialog(title, msg, icon, button = null) {
  return new Promise(resolve => {
    const modal = byId('confirm-modal');
    const choiceField = confirmTexts(title, msg, icon, button);
    modal.classList.add('open');
    const btnYes = byId('cd-confirm');
    const btnNo = byId('cd-cancel');
    /** @param {string | null} result */
    function cleanup(result) {
      modal.classList.remove('open');
      btnYes.onclick = null;
      btnNo.onclick = null;
      modal.onclick = null;
      resolve(result);
    }
    const selected = () =>
      /** @type {HTMLInputElement | null} */ (choiceField.querySelector('input:checked'))?.value || '';
    btnYes.onclick = () => cleanup(button?.choice ? selected() : '');
    btnNo.onclick = () => cleanup(null);
    modal.onclick = e => {
      if (e.target === modal) cleanup(null);
    };
  });
}

const confirmPromptState = viewState(() => ({
  /** passkeys.js registers here when the browser can do passkeys: an import the other way
   * round would make this core module load a view.
   * @type {(() => Promise<object | null>) | null} */
  fetchPasskey: null,
}));
/** @param {() => Promise<object | null>} fn */
export function setPasskeyFetch(fn) {
  confirmPromptState.fetchPasskey = fn;
}

/**
 * The server names the proof it wants (`step_up`); the dialog asks for exactly that and repeats.
 * @template T
 * @param {(proof: Record<string, unknown>) => Promise<T>} call
 * @param {string} [passwordField] the route's name for the password
 * @param {string} [codeField] the route's name for the factor's code
 * @param {{ title: string, text: string, confirm?: string }} [about] makes the proof dialog the only question
 * @returns {Promise<T | null>} the response, or null when cancelled
 */
export async function withStepUp(call, passwordField = 'password', codeField = 'code', about) {
  let d = await call({});
  for (let attempt = 0; attempt < 5; attempt++) {
    const a = /** @type {{ step_up?: string, passkey?: boolean, code?: string, error?: string } | null} */ (d);
    if (!a?.step_up || a.code === 'too_many_failed_attempts') return d;
    const proof = await nextProof(a, attempt, about);
    if (!proof) return null;
    d = await call(
      'password' in proof ? { [passwordField]: proof.password } : 'code' in proof ? { [codeField]: proof.code } : proof,
    );
  }
  return d;
}

/**
 * Administrator steps name the password `admin_password`: creating an account sends the new one as `password`.
 * @template T
 * @param {(proof: Record<string, unknown>) => Promise<T>} call
 * @returns {Promise<T | null>} the response, or null when cancelled
 */
export function withAdminStepUp(call) {
  return withStepUp(call, 'admin_password');
}

/** What the refusal `a` asks for: the dialog, or at once the passkey.
 * @param {{ step_up?: string, passkey?: boolean, code?: string, error?: string }} a @param {number} attempt
 * @param {{ title: string, text: string, confirm?: string }} [about] */
function nextProof(a, attempt, about) {
  if (a.code === 'passkey_required' && confirmPromptState.fetchPasskey) return passkeyAtOnce();
  return askProof(
    a.step_up === 'password',
    !!a.passkey && !!confirmPromptState.fetchPasskey,
    attempt ? (a.code === 'current_password_wrong' ? tText('stepup.password_wrong') : a.error) : '',
    about,
  );
}

/** „Nur Passkey“: no field would be accepted, so the browser's passkey dialog comes at once; null if cancelled.
 * @returns {Promise<{ passkey: object } | null>} */
async function passkeyAtOnce() {
  const passkey = await confirmPromptState.fetchPasskey?.();
  return passkey ? { passkey } : null;
}

/** The refusal under its field, linked for screen readers; an empty text clears it.
 * @param {HTMLInputElement} field @param {string} text */
function proofError(field, text) {
  const message = byId(`${field.id}-error`);
  message.textContent = text;
  message.hidden = !text;
  if (text) {
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', message.id);
  } else {
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
  }
}

/** With `about` the step is already explained: only the sentence naming the proof follows.
 * @param {boolean} password @param {boolean} passkey @param {boolean} explained */
function proofText(password, passkey, explained) {
  if (explained) return `stepup.proof.${password ? 'password' : 'code'}${passkey ? '_or_passkey' : ''}`;
  if (password) return 'stepup.password_text';
  return passkey ? 'stepup.code_or_passkey' : 'stepup.code_text';
}

/**
 * @param {boolean} password @param {boolean} passkey @param {string | undefined} error
 * @param {{ title: string, text: string, confirm?: string }} [about]
 * @returns {Promise<{ password: string } | { code: string } | { passkey: object } | null>}
 */
function askProof(password, passkey, error, about) {
  return new Promise(resolve => {
    const modal = byId('stepup-modal');
    const pw = /** @type {HTMLInputElement} */ (byId('su-pw')),
      code = /** @type {HTMLInputElement} */ (byId('su-code'));
    byId('su-pw-wrap').hidden = !password;
    byId('su-code-wrap').hidden = password;
    byId('su-passkey').hidden = !passkey;
    pw.value = code.value = '';
    const text = proofText(password, passkey, !!about);
    byId('su-title').textContent = about?.title ?? tText('stepup.title');
    // A consent names its action on the button; a bare "Bestätigen" left open what is agreed to.
    byId('su-confirm').textContent = about?.confirm ?? tText('stepup.confirm');
    // The explanation stays; a refusal stands under the field it concerns, like any field error.
    byId('su-msg').textContent = about ? `${about.text} ${tText(text)}` : tText(text);
    const field = password ? pw : code;
    for (const f of [pw, code]) proofError(f, f === field ? error || '' : '');
    modal.classList.add('open');
    setTimeout(() => field.focus(), 0);
    /** @param {{ password: string } | { code: string } | { passkey: object } | null} result */
    const done = result => {
      pw.value = code.value = '';
      // A revealed password must not greet the next confirmation in plain text.
      pw.type = 'password';
      const eye = document.querySelector('[data-click="toggleSecret"][data-arg="su-pw"]');
      eye?.setAttribute('aria-pressed', 'false');
      eye?.querySelector('use')?.setAttribute('href', '#i-eye');
      modal.classList.remove('open');
      for (const id of ['su-confirm', 'su-cancel', 'su-passkey']) byId(id).onclick = null;
      resolve(result);
    };
    byId('su-confirm').onclick = () => done(password ? { password: pw.value } : { code: code.value.trim() });
    byId('su-cancel').onclick = () => done(null);
    byId('su-passkey').onclick = async () => {
      const assertion = await confirmPromptState.fetchPasskey?.();
      if (assertion) done({ passkey: assertion });
    };
  });
}
