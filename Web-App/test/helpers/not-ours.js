/**
 * German names the code does not own, per group with the reason: stored values, wire values of older
 * clients, environment variables and foreign names. test/ratchets.test.js exempts them; an entry
 * without an occurrence is red there.
 */
/** Dictionaries of names that are not ours: the Kotlin types (Android), and the keys of
 * shared/design-tokens.json, which the Android build reads as well. */
const NOT_OUR_FILES = new Set(['scripts/contract-kotlin-mapping.js', 'scripts/generate-design-tokens.js']);
/** German names the server does not own, per group; each one is a value that lives outside the code. */
const NOT_OURS = {
  /** Stored: database columns, JSON keys in run_state, job payloads, setting keys, session fields,
   * trash kinds. Renaming them voids what is already stored. */
  STORED: [
    'pruefsumme',
    'sitzungsVersion',
    'angemeldetAm',
    'eingabe',
    'nur_ausweichquelle',
    'versuch',
    'schritt',
    'geheimnisse',
    'vorschauen',
    'katalog',
    'anleitungen',
    'set_bilder',
    'kaufpreise',
    'einrichtung_erledigt',
    'gutschein_land',
    'figur',
    'teil',
    'nummern',
    'zeit',
    'ergebnis',
    // Payloads of queued jobs: csv_import (lauf, rows[].error.wert), price_refresh (items[].farbe).
    'lauf',
    'wert',
    'farbe',
  ],
  /** On the wire: a field the UI reads (contract.d.ts does not list it), a QR validity older pages send. */
  WIRE: ['abdeckung', 'unbegrenzt'],
  /** Names of others: Node's TLS option, operator environment variables, the keys of the security
   * events in the JSON log line (README), which log tools read. */
  EXTERNAL: ['servername', 'DB_LESEN_USER', 'TEST_NACHLAUF', 'ereignis', 'konto', 'zugang'],
};

const NOT_OURS_IN_TESTS = {
  /** Environment variables that Caddy, compose, the operator scripts and the workflow steps read. */
  ENVIRONMENT: [
    'VORGELAGERTER_PROXY',
    'BRICK_TLS_AUSSTELLER',
    'BRICK_TLS_OPTIONEN',
    'BRICK_CA_EIGEN',
    'CA_ORDNER',
    'CA_OHNE_NAMENSBESCHRAENKUNG',
    'NEU',
    'WURZEL_SCHLUESSEL',
    'BACKUP_KLARTEXT',
    'BACKUP_AGE_EMPFAENGER',
    'BACKUP_AGE_IDENTITAET',
    'BACKUP_SCHLUESSEL_ZIEL',
    'SCHLUESSEL_ORDNER',
    'ALTER_SCHLUESSEL',
    'SCHLUESSEL_EIGNER',
    'ZIEL_UID',
    'MARKE',
  ],
  /** Old variable names the configuration still accepts and reports as renamed. */
  OLD_ENVIRONMENT: ['AUFTRAG_PARALLEL', 'ROLLE', 'APP_BASE_URL_FEHLT_OK'],
  /** Stored: a CSV column of older exports, the
   * old device settings theme-boot.js moves, and the design names (data-theme, kept per account). */
  STORED: [
    'erfassungsdatum',
    'bim_dunkel',
    'bim_lager_gallery',
    'bim_scope_merkliste',
    'bim_teile_ordnung',
    'bim_einst_abschnitt',
    'bim_alarm_marke_7',
    'noppe',
    'hochglanz',
    'werkbank',
  ],
  /** Keys of shared/design-tokens.json, which the Android build reads too. */
  SHARED_FILES: ['steine', 'werte', 'erbt'],
  /** Names of others: Node's process.getuid and Symbol.iterator, esbuild's sourcefile. */
  EXTERNAL: ['getuid', 'iterator', 'sourcefile'],
};

// in i18n.js) and names the frontend does not own, listed here per group with their reason.
const NOT_OURS_UI = {
  /** Fields and values of the API that the contract (contract.d.ts, openapi.json) does not list. */
  API_VALUES: ['voll', 'abstand', 'konto', 'unveraendert', 'X-Gutschein-Befunde', 'abdeckung', 'kaufpreis'],
  /** Codes the server sends in monitor and log entries; the UI maps them to texts. */
  SERVER_CODES: [
    'images_reload',
    'catalog_followup',
    'rework',
    'images',
    'instructions',
    'followup',
    'prices',
    'price_refresh',
    'image_followup',
    'cleanup',
    'cleanup_daily',
    'account_files',
    'zuordnung',
    'gleich_vermerkt',
    'korrigiert',
  ],
  /** German server texts the job monitor recognises until the server sends codes for them. */
  SERVER_TEXTS: ['Alle', 'Bilder', 'Keine', 'bereit', 'zum', 'aktualisiert', 'Starte', 'gecacht', 'Fehler', 'erledigt'],
  /** Classes whose suffix is a job status from the server (mon-${status}). */
  STATUS_CLASSES: ['mon-fehler'],
  /** Addresses in the browser bar (#/sammlung?suche=…): bookmarks keep working. */
  ADDRESSES: [
    'sammlung',
    'minifiguren',
    'finanzen',
    'katalog',
    'mehr',
    'hintergrund',
    'einstellungen',
    'gutscheine',
    'alarme',
    'lagerorte',
    'haushalt',
    'daten',
    'benutzer',
    'konfiguration',
    'suche',
    'sortierung',
    'von',
    'kategorie',
    'merkliste',
    'ersatz',
    'teile',
    'zustand',
    'ordnung',
    'farbe',
    'papierkorb',
    'vergleich',
  ],
  /** Old device settings that theme-boot.js moves to their English keys once. */
  OLD_STORAGE: [
    'bim_rb_hinweis_weg',
    'bim_scope_merkliste',
    'bim_einst_abschnitt',
    'bim_dunkel',
    'immer',
    'bim_teile_ordnung',
    // Values of bim_teile_ordnung before the order became English; parts.js reads them once more.
    'farbe',
    'menge',
  ],
  /** File name users get when saving an instruction without a name of its own. */
  USER_TEXT: ['anleitung.pdf'],
  /** A constant of the Android app that a comment names; the app's own rename is its business. */
  ANDROID_NAMES: ['Alarmeingabe.RUHE_MS'],
};

/**
 * German names outside identifiers that stay on purpose: renaming them would need a migration of
 * stored data or a step by every operator. The file is where the name lives; ratchets.test.js
 * checks that it is still there, so a rename removes its entry here.
 */
const FROZEN = [
  {
    name: 'pruefsumme',
    file: 'db/migrate.ts',
    why: 'column of schema_migrations in every database; a rename is a migration the migration runner itself depends on',
  },
  {
    name: 'vor_migration_',
    file: 'db/migrate.ts',
    why: 'prefix of the backup schemas earlier migrations left; restore and cleanup scripts look for it',
  },
  {
    name: 'altbestand_v2',
    file: 'startup/database.ts',
    why: 'key in run_state of every database; a new name runs the legacy conversion once more on each server',
  },
  {
    name: 'schluessel',
    file: 'compose.yaml',
    why: "compose service and host directory ./schluessel of the data key; operators' volumes and backups name it",
  },
  {
    name: 'geheimnisse/',
    file: 'compose.yaml',
    why: 'host directory of the compose secrets; existing installations keep their files there',
  },
];

module.exports = { NOT_OUR_FILES, NOT_OURS, NOT_OURS_IN_TESTS, NOT_OURS_UI, FROZEN };
