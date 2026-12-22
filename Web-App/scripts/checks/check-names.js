#!/usr/bin/env node
'use strict';

/**
 * Names that say what they hold: no exported name under three characters (a reader of the importing file
 * cannot guess `G` or `Q`), and no German name in code (CLAUDE.md: code is English; stored values, wire
 * names of older clients and foreign names stay as they are, so only declared names count, not object
 * keys or properties). Part of `npm run lint`.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseSync } = require('@swc/core');

const ROOT = path.join(__dirname, '..', '..');
const SEARCHED = [
  'server.ts',
  'src',
  'routes',
  'startup',
  'db',
  'jobs',
  'clients',
  'scripts',
  'public/js',
  'public/i18n.js',
];
const SKIPPED = [
  'db/migrations/',
  'db/rows.ts',
  'public/js/chunks/',
  'public/js/app.bundle.js',
  'public/js/share.bundle.js',
];

/** Short exported names everyone knows. */
const SHORT_ALLOWED = new Map([
  ['t', 'the translation call, as gettext and every i18n library name it'],
  ['DE', 'ISO 639-1 language code'],
  ['EN', 'ISO 639-1 language code'],
  ['FR', 'ISO 639-1 language code'],
  ['IT', 'ISO 639-1 language code'],
]);

/** Whole German words as they appear in a camelCase or snake_case name; English homographs (tag, post,
 * listen, alt, name, start, filter, minute) are left out, they would only produce noise. */
const GERMAN = new Set(
  `anzahl menge preis preise zustand zustaende eintrag eintraege benutzer konto konten datei dateien ordner
  speicher schluessel wert werte kauf kaeufe gutschein gutscheine anleitung anleitungen farbe farben bild bilder
  fehler meldung meldungen hinweis aufstocken ergaenzen zweit vergleich richtung schwelle gekauft geschenk lager
  nummer nummern teile teil stueck fertig laden loeschen aendern neue zeile zeilen spalte seite seiten suche
  gesamt summe betrag betraege waehrung bestand sammlung haushalt mitglied zugang geraet geraete abruf ziel knopf
  feld felder wort woerter kopf breite hoehe frist grenze ausnahme grund frage antwort gross klein leer voll offen
  ohne oder nicht kein keine fuer ueber unter alle jede eigen eigene fremd falsch gueltig ungueltig sichtbar
  versteckt gesperrt erlaubt mehr weniger ausser erfassung einrichtung anmeldung abmeldung sperre sperren pruefen
  pruefung daten monat jahr woche stunde zeit datum aktuell vorher nachher letzte erste naechste liste eintragen
  speichern senden holen lesen schreiben zeigen anzeigen oeffnen schliessen zurueck weiter abbrechen bestaetigen
  wahl auswahl vorschau ansicht umbenennen verschieben kopieren einfuegen ersetzen ergebnis ergebnisse fortschritt
  stufe schritt zaehler zahl zahlen kosten verkauf einkauf gewinn verlust bewertung kategorie kategorien figuren
  figur steine stein platte vorlage befehl aufgabe auftrag auftraege warteschlange sitzung passwort kennwort
  anmelden abmelden benutzername vorname nachname adresse hilfe einstellung einstellungen sprache lagerort
  lagerorte speicherort gueltigkeit erfasst erfassen einrichten erledigt vergleichen setnummer teilenummer
  zeitzone ablauf abgelaufen aussteller glied kennung signatur wurzel`.split(/\s+/),
);

/**
 * A German name that is a stored value or a foreign name, with the file and why.
 * @type {{ file: string, name: string, why: string }[]}
 */
const GERMAN_ALLOWED = [];

/** @param {string} name */
const words = name =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_$]+/)
    .map(w => w.toLowerCase())
    .filter(Boolean);

/** @param {string} name */
const german = name => /[äöüß]/i.test(name) || words(name).some(w => GERMAN.has(w));

/** The names a binding pattern declares. @param {any} p @returns {string[]} */
function bindings(p) {
  if (!p) return [];
  switch (p.type) {
    case 'Identifier':
      return [p.value];
    case 'ObjectPattern':
      return p.properties.flatMap((/** @type {any} */ q) =>
        q.type === 'AssignmentPatternProperty' ? [q.key.value] : bindings(q.value ?? q.argument),
      );
    case 'ArrayPattern':
      return p.elements.flatMap(bindings);
    case 'AssignmentPattern':
      return bindings(p.left);
    case 'RestElement':
      return bindings(p.argument);
    default:
      return [];
  }
}

const NAMED = /^(FunctionDeclaration|ClassDeclaration|TsTypeAliasDeclaration|TsInterfaceDeclaration)$/;

/** What one node declares. @param {any} n @returns {string[]} */
function declaredBy(n) {
  if (n.type === 'VariableDeclarator') return bindings(n.id);
  if (n.type === 'Parameter' || n.type === 'Param') return bindings(n.pat);
  if (NAMED.test(n.type)) return [n.identifier?.value ?? n.id?.value ?? ''];
  if (n.type === 'ClassMethod' && n.key?.value) return [n.key.value];
  return [];
}

/** What one node exports by name. @param {any} n @returns {string[]} */
function exportedFrom(n) {
  if (n.type === 'ExportDeclaration') return exportedBy(n.declaration);
  if (n.type === 'ExportNamedDeclaration')
    return n.specifiers.map((/** @type {any} */ s) => (s.exported ?? s.orig)?.value ?? '');
  return [];
}

/** @param {any} n @param {Set<string>} declared @param {Set<string>} exported */
function visit(n, declared, exported) {
  if (!n || typeof n !== 'object') return;
  const children = Array.isArray(n) ? n : Object.keys(n).flatMap(k => (k === 'span' ? [] : [n[k]]));
  if (!Array.isArray(n)) {
    for (const x of declaredBy(n)) declared.add(x);
    for (const x of exportedFrom(n)) exported.add(x);
  }
  for (const c of children) visit(c, declared, exported);
}

/**
 * The names a module declares and the names it exports.
 * @param {any} ast
 */
function namesOf(ast) {
  /** @type {Set<string>} */
  const declared = new Set();
  /** @type {Set<string>} */
  const exported = new Set();
  visit(ast.body, declared, exported);
  return { declared, exported };
}

/** @param {any} d @returns {string[]} */
function exportedBy(d) {
  if (d.declarations) return d.declarations.map((/** @type {any} */ v) => v.id?.value ?? '');
  return [d.identifier?.value ?? d.id?.value ?? ''];
}

/** @param {string} root @param {string} rel @param {string[]} out */
function collect(root, rel, out) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs) || SKIPPED.some(x => rel === x || rel.startsWith(x))) return out;
  if (!fs.statSync(abs).isDirectory()) {
    if (/\.(ts|js|cjs|mjs)$/.test(rel) && !rel.endsWith('.d.ts')) out.push(rel);
    return out;
  }
  for (const e of fs.readdirSync(abs, { withFileTypes: true }))
    if (e.name !== 'node_modules' && e.name !== 'vendor') collect(root, `${rel}/${e.name}`, out);
  return out;
}

/** @param {string} root @returns {string[]} the findings */
function check(root) {
  const findings = [];
  for (const rel of SEARCHED.flatMap(r => collect(root, r, []))) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    const ast = parseSync(src, { syntax: rel.endsWith('.ts') ? 'typescript' : 'ecmascript', target: 'es2022' });
    const { declared, exported } = namesOf(ast);
    for (const name of exported)
      if (name && name.length < 3 && !SHORT_ALLOWED.has(name))
        findings.push(`${rel}: exported name ${name} is shorter than three characters; say what it holds`);
    for (const name of declared)
      if (german(name) && !GERMAN_ALLOWED.some(a => a.file === rel && a.name === name))
        findings.push(`${rel}: ${name} is German; code is English (CLAUDE.md)`);
  }
  return findings;
}

if (require.main === module) {
  const findings = check(ROOT);
  if (findings.length) {
    console.error(`[names] ${findings.length} name(s):\n  ${findings.join('\n  ')}`);
    process.exit(1);
  }
  console.log('[names] exported names have three characters or more, declared names are English');
}

module.exports = { check, german };
