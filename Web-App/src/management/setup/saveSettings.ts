/** POST /settings without HTTP. Here instead of in src/settings, because mail, log
 * and Brickset queue are higher levels (scripts/checks/layers.js). */
import { SECRET_KEYS, isMasked, checkedGlobalValue } from '../../settings';
import { failDomain } from '../../infra/errorTexts';
import { inSystemContext } from '../../infra/accountContext';
import { GLOBAL_SETTINGS, ACCOUNT_SETTINGS } from '../../contract/settings';
import type { Input } from '../../contract';
import { isSensitive } from '../dataExport';
import type { MailServer } from '../../mail';
import { bricksetLimitSet, runPriceJobNow } from '../service';
import type { ManagementContext } from '../context';

type SettingsInput = Input<'POST /api/v2/settings'>;

export interface SaveSettingsOptions {
  uid: number;
  name: string;
  /** Admin, and an app token already has the approval (route). */
  admin: boolean;
}

/** Whether an admin part is present: only then does an app token need the approval. */
export const hasGlobalValues = (e: SettingsInput) => GLOBAL_SETTINGS.some(k => e[k] !== undefined);

/** The changed sensitive keys (mail server, registration, API keys): they redirect
 * reset mails or open registration, so the administrators get a hint below. A first
 * API key redirects nothing; neither does the setup wizard's first entry. */
async function sensitiveKeys(k: ManagementContext, e: SettingsInput): Promise<string[]> {
  const sensitive: string[] = [];
  const setup = !(await k.settings.globalValue('einrichtung_erledigt'));
  for (const key of GLOBAL_SETTINGS.filter(isSensitive)) {
    const fresh = e[key];
    if (fresh === undefined || (SECRET_KEYS.has(key) && isMasked(fresh))) continue;
    const previous = String((await k.settings.globalValue(key)) ?? '');
    if (
      String(fresh) === previous ||
      (setup && previous === '' && !key.startsWith('smtp_') && key !== 'registration_enabled')
    )
      continue;
    sensitive.push(key);
  }
  return sensitive;
}

/** The mail server in force before the change, so the hint does not travel through one an intruder has just
 * entered; undefined if there was none that could send. */
async function serverBefore(k: ManagementContext, sensitive: string[]): Promise<MailServer | undefined> {
  if (!sensitive.some(key => key.startsWith('smtp_')) || !(await k.mail.mailConfigured())) return undefined;
  const server: MailServer = {};
  for (const key of GLOBAL_SETTINGS.filter(s => s.startsWith('smtp_')))
    server[key] = String((await k.settings.globalValue(key)) ?? '');
  return server;
}

/** A mask sent back unchanged is not a new value, otherwise every save would
 * overwrite the real keys with dots. */
async function writeGlobal(k: ManagementContext, uid: number, e: SettingsInput): Promise<string[]> {
  const changed: string[] = [];
  for (const key of GLOBAL_SETTINGS) {
    if (e[key] === undefined || (SECRET_KEYS.has(key) && isMasked(e[key]))) continue;
    if (String(e[key]) !== String((await k.settings.globalValue(key)) ?? '')) changed.push(key);
    await k.settings.setGlobalValue(key, e[key]);
  }
  if (changed.length) await k.accountAdmin.rememberAdminAction(uid, uid, 'settings_changed', changed.join(', '));
  // Whoever saved the mail form has seen the hint about the old exception.
  if (GLOBAL_SETTINGS.some(k => k.startsWith('smtp_') && e[k] !== undefined))
    await k.settings.deleteGlobalValues('smtp_insecure_tls');
  return changed;
}

/** Before anything is written: every rule, and what a switch needs to work at all. */
async function checkGlobal(k: ManagementContext, e: SettingsInput): Promise<void> {
  GLOBAL_SETTINGS.filter(key => e[key] !== undefined).forEach(key => {
    checkedGlobalValue(key, e[key]);
  });
  if (
    String(e.registration_enabled) === '1' &&
    (await k.settings.globalValue('registration_enabled')) !== '1' &&
    !(await k.mail.mailReady(e))
  )
    failDomain('invalid', 'registration_needs_mail');
  // Without its key every price would stay empty; the key may come in the same request.
  if (
    e.price_service === 'brickowl' &&
    (await k.settings.globalSetting('price_service')) !== 'brickowl' &&
    !(e.brickowl_api_key ?? (await k.settings.globalValue('brickowl_api_key')))
  )
    failDomain('invalid', 'price_service_needs_key');
}

/** What a changed price service or key sets going. */
async function followPriceService(k: ManagementContext, changed: string[]): Promise<void> {
  // Brick Owl's data takes minutes to load: started with the key, not with the first look at a price.
  if (changed.includes('brickowl_api_key')) await k.finances.brickowlKeyChanged();
  if (changed.includes('price_service')) await runPriceJobNow(k);
}

/** All writes including the log in one transaction: if one value fails,
 * none of the others is left half saved. */
export async function saveSettings(k: ManagementContext, e: SettingsInput, o: SaveSettingsOptions): Promise<void> {
  const global = o.admin && hasGlobalValues(e);
  if (global) await checkGlobal(k, e);
  const sensitive = global ? await sensitiveKeys(k, e) : [];
  const oldServer = await serverBefore(k, sensitive);

  // The currency applies to the whole household and therefore needs the system frame, which
  // cannot be entered within a transaction: beforehand and on its own. If it fails,
  // nothing has been written yet; the price job only follows a real change.
  if (e.currency !== undefined) await k.settings.setUserSetting(o.uid, 'currency', e.currency);
  // Global values are only written by the system role (0117): then the whole transaction in its frame.
  const frame = <T>(f: () => Promise<T>) => (global ? inSystemContext('globale Einstellungen', f) : f());
  const { bricksetOld, changed } = await frame(() =>
    k.transact(async t => {
      const previous =
        global && e.api_limit_brickset !== undefined ? await t.settings.globalSetting('api_limit_brickset') : null;
      const changed = global ? await writeGlobal(t, o.uid, e) : [];
      for (const key of ACCOUNT_SETTINGS)
        if (key !== 'currency' && e[key] !== undefined) await t.settings.setUserSetting(o.uid, key, e[key]);
      return { bricksetOld: previous, changed };
    }),
  );
  if (!global) return;
  // Only after the COMMIT: a cache would otherwise still read the old value.
  await k.settings.notifyGlobalChange();
  await followPriceService(k, changed);
  // A first mail server alone replaces nobody's way to be told.
  if (oldServer || sensitive.some(k => !k.startsWith('smtp_')))
    k.account.notifyAdminsInBackground('settings_changed', { account: sensitive.join(', '), actor: o.name }, oldServer);
  if (bricksetOld !== null) await bricksetLimitSet(k, bricksetOld, parseInt(String(e.api_limit_brickset), 10));
}
