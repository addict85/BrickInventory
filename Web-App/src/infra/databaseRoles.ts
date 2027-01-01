/** What the services db-roles and db-grants are told: the name and password of every database role. Apart
 * from config.ts, because only these two one-off services get the superuser's password; the running app
 * never does, so a break-in there cannot reach the whole database. */
import { type Environment, secretsFromFiles } from './configEnvironment';

/** `setting`: the prefix postgres/app-role.sql reads (brickinventory.<setting>_role and …_password). The
 * default names stand in installed databases; brickinventory_lesen keeps its German one. An optional
 * password may be empty: that role then exists, but nobody can sign in with it. */
const ROLES = [
  { setting: 'app', user: 'DB_APP_USER', password: 'DB_APP_PASSWORD', name: 'brickinventory_app' },
  { setting: 'mig', user: 'DB_MIGRATION_USER', password: 'DB_MIGRATION_PASSWORD', name: 'brickinventory_migration' },
  { setting: 'sys', user: 'DB_SYSTEM_USER', password: 'DB_SYSTEM_PASSWORD', name: 'brickinventory_system' },
  { setting: 'jobs', user: 'DB_JOBS_USER', password: 'DB_JOBS_PASSWORD', name: 'brickinventory_jobs' },
  {
    setting: 'web',
    user: 'DB_SYSTEM_WEB_USER',
    password: 'DB_SYSTEM_WEB_PASSWORD',
    name: 'brickinventory_system_web',
    optional: true,
  },
  {
    setting: 'sysjobs',
    user: 'DB_SYSTEM_JOBS_USER',
    password: 'DB_SYSTEM_JOBS_PASSWORD',
    name: 'brickinventory_system_jobs',
    optional: true,
  },
  {
    setting: 'read',
    user: 'DB_LESEN_USER',
    password: 'PGWEB_DB_PASSWORD',
    name: 'brickinventory_lesen',
    optional: true,
  },
] as const;

export interface RoleSettings {
  connection: { host: string; port: number; user: string; password: string; database: string };
  /** brickinventory.* settings for the session, by name. */
  settings: Record<string, string>;
}

/** Reads and checks everything before the database is touched, and throws with the variable's name, never
 * its value. Two roles with one password would be one role: whoever has the weaker one has the other. */
export function roleSettings(env: Environment): RoleSettings {
  const errors = secretsFromFiles(env, ['PGPASSWORD', ...ROLES.map(r => r.password)]);
  const settings: Record<string, string> = {};
  const passwords = new Map<string, string>();
  const claim = (variable: string, password: string) => {
    const same = passwords.get(password);
    if (same) errors.push(`${variable} must differ from ${same}`);
    else passwords.set(password, variable);
  };
  // DB_PASSWORD is what operators know the superuser's password as (secrets/db_password).
  if (env.PGPASSWORD) claim('DB_PASSWORD', env.PGPASSWORD);
  for (const r of ROLES) {
    const password = env[r.password] ?? '';
    if (password) claim(r.password, password);
    else if (!('optional' in r) && !errors.some(e => e.startsWith(r.password)))
      errors.push(`${r.password} missing — sh scripts/ops/setup-secrets.sh, see UPGRADE.md#eigene-datenbankrolle`);
    settings[`brickinventory.${r.setting}_role`] = env[r.user]?.trim() || r.name;
    settings[`brickinventory.${r.setting}_password`] = password;
  }
  if (errors.length) throw new Error(errors.join('\n'));
  return {
    connection: {
      host: env.PGHOST || 'postgres',
      port: Number(env.PGPORT) || 5432,
      user: env.PGUSER || 'brickinventory',
      password: env.PGPASSWORD ?? '',
      database: env.PGDATABASE || 'brickinventory',
    },
    settings,
  };
}
