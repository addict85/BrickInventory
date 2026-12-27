/** data-theme already in the delivered HTML, so the page doesn't first flash the default theme. */
import fs from 'node:fs';
import { WEB_DIR } from '../infra/appPaths';
import { LANGUAGES, type Language } from '../infra/errorTexts';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DESIGNS } from '../settings';
import { stampAssetsCached } from '../infra/assetStamp';
import { attempts } from '../infra/result';
import type { ProfileContext } from './context';
import { processWide } from '../infra/processWide';

const INDEX_PATH = path.join(WEB_DIR, 'index.html');
const PRELOAD_PATH = path.join(WEB_DIR, 'js', 'preload.json');

/** The build's chunk lists (scripts/frontend-delivery.js writePreloads). */
interface Preloads {
  entry: string[];
  parts: Record<string, string[]>;
  locales: Record<string, string>;
}

/** index.html and its style hash, last-read theme: once per process. */
const Z = processWide('indexHtml', () => ({
  style: null as { mtime: number; hash: string } | null,
  html: null as string | null,
  mtime: 0,
  theme: null as string | null,
  themeAt: 0,
  preloads: null as { mtime: number; value: Preloads | null } | null,
}));

/** CSP source for the one inline block <style id="start-style"> (start skeleton), else ''. */
export function startPageStyleHash(production: boolean): string {
  const mtime =
    production && Z.style ? Z.style.mtime : (fs.statSync(INDEX_PATH, { throwIfNoEntry: false })?.mtimeMs ?? 0);
  if (Z.style && Z.style.mtime === mtime) return Z.style.hash;
  const m = /<style id="start-style">([\s\S]*?)<\/style>/.exec(
    fs.existsSync(INDEX_PATH) ? fs.readFileSync(INDEX_PATH, 'utf8') : '',
  );
  Z.style = {
    mtime,
    hash: m
      ? `'sha256-${createHash('sha256')
          .update(m[1] ?? '')
          .digest('base64')}'`
      : '',
  };
  return Z.style.hash;
}

// Process-local; simpler than LISTEN/NOTIFY for a setting that rarely changes.
const THEME_TTL_MS = 30_000;

function forgetTheme() {
  Z.theme = null;
}

async function readIndex(production: boolean): Promise<string> {
  if (Z.html !== null && production) return Z.html;
  // One handle for stat and content: both are then guaranteed to belong to the same file.
  const file = await fs.promises.open(INDEX_PATH, 'r');
  try {
    const st = await file.stat();
    if (Z.html === null || st.mtimeMs !== Z.mtime) {
      Z.html = stripComments(await file.readFile('utf8'));
      Z.mtime = st.mtimeMs;
    }
  } finally {
    await file.close();
  }
  return Z.html;
}

/** Every link marked data-source-link points to the configured source (AGPL section 13): a fork that
 * changes the code names its own. The value is a checked https address; quotes and markup are escaped anyway. */
function insertSourceLink(html: string, sourceUrl: string): string {
  const href = sourceUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return html.replace(/(<a\b[^>]*\sdata-source-link\b[^>]*\shref=")[^"]*(")/g, `$1${href}$2`);
}

/** Developer comments belong in the source, not in every delivery. */
function stripComments(html: string): string {
  // Repeated: a leftover like "<!<!---->--" would form a new comment after one pass.
  let before: string;
  do {
    before = html;
    html = html.replace(/[ \t]*<!--[\s\S]*?-->[ \t]*\n?/g, '');
  } while (html !== before);
  return html;
}

/** Only the default sits in the cache; logged in, the user's own theme counts. */
async function currentTheme(k: ProfileContext, userId?: number): Promise<string> {
  if (userId) {
    const { own } = await k.settings.themeFor(userId);
    if (own) return own;
  }
  if (Z.theme !== null && k.clock.now() - Z.themeAt < THEME_TTL_MS) return Z.theme;
  // The start page still loads with a disrupted database, then classic and uncached.
  const read = await attempts('index-html:theme', k.settings.globalValue('app_theme'));
  if (!read.ok) return 'classic';
  const stored = read.value;
  const chosen: string = stored && DESIGNS.includes(stored) ? stored : 'classic';
  Z.theme = chosen;
  Z.themeAt = k.clock.now();
  return chosen;
}

const LANGS: readonly string[] = LANGUAGES;

/** Chunk addresses only: anything else in the file would end up in an attribute. */
const chunkList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string' && /^\/js\/chunks\/[\w.-]+\.js$/.test(c)) : [];

/** preload.json, read again when it changes; a build without it (or a broken one) means no preloads. */
function readPreloads(production: boolean): Preloads | null {
  const mtime =
    production && Z.preloads ? Z.preloads.mtime : (fs.statSync(PRELOAD_PATH, { throwIfNoEntry: false })?.mtimeMs ?? 0);
  if (Z.preloads && Z.preloads.mtime === mtime) return Z.preloads.value;
  let value: Preloads | null = null;
  try {
    const raw = JSON.parse(fs.readFileSync(PRELOAD_PATH, 'utf8')) as Record<string, unknown>;
    const parts = (raw.parts ?? {}) as Record<string, unknown>;
    const locales = (raw.locales ?? {}) as Record<string, unknown>;
    value = {
      entry: chunkList(raw.entry),
      parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, chunkList(v)])),
      locales: Object.fromEntries(Object.entries(locales).flatMap(([k, v]) => chunkList([v]).map(c => [k, c]))),
    };
  } catch {
    value = null;
  }
  Z.preloads = { mtime, value };
  return value;
}

const moduleLink = (href: string) => `<link rel="modulepreload" href="${href}">`;
/** `/js/chunks/x.js` → `x`, as core/on-demand.js preloadPart reads it back. */
const chunkName = (href: string) => href.slice('/js/chunks/'.length, -'.js'.length);

/**
 * Module preloads in the head: the bundle and the entry's chunks for everyone, and with a session the
 * app's chunks, its texts and its stylesheets, which otherwise each wait for the module before them.
 * The views' chunks stay in <template id="part-preloads">: only the page knows its address
 * (core/on-demand.js preloadPart).
 */
export function insertPreloads(html: string, preloads: Preloads | null, signedIn: boolean, lang: string): string {
  if (!preloads) return html;
  const bundle = /<script type="module" src="(\/js\/app\.bundle\.js[^"]*)"/.exec(html)?.[1];
  const links = [...(bundle ? [moduleLink(bundle)] : []), ...preloads.entry.map(c => moduleLink(c))];
  if (signedIn) {
    links.push(...(preloads.parts.app ?? []).map(c => moduleLink(c)));
    const texts = preloads.locales[lang];
    if (texts) links.push(moduleLink(texts));
    const styles = [...html.matchAll(/<template class="part-styles">([\s\S]*?)<\/template>/g)].map(m => m[1]).join('');
    for (const m of styles.matchAll(/<link rel="stylesheet" (href="[^"]+")([^>]*\sdata-part="app"[^>]*)>/g)) {
      const media = /\smedia="[^"]*"/.exec(m[2] ?? '')?.[0] ?? '';
      links.push(`<link rel="preload" as="style" ${m[1]}${media}>`);
    }
    // One element per part with its chunks' names: a link per chunk made the page cross another
    // round trip's worth of bytes.
    const views = Object.entries(preloads.parts)
      .filter(([name, chunks]) => name !== 'app' && chunks.length)
      .map(([name, chunks]) => `<i data-part="${name.replace(/[^\w-]/g, '')}">${chunks.map(chunkName).join(' ')}</i>`);
    links.push(`<template id="part-preloads">${views.join('')}</template>`);
  }
  // In the head: the bundle's script stands at the end of the page, after every stylesheet.
  return html.replace(/<\/head>/i, `${links.join('\n')}\n</head>`);
}

/** Pulls the theme's stylesheets out of <template id="theme-styles"> and in front of the
 * template: as part of the HTML they hold the first paint like any stylesheet, so the page
 * appears in the right theme right away. The rest stay in the template and don't load. */
export function releaseThemeStyles(html: string, theme: string): string {
  return html.replace(/<template id="theme-styles">([\s\S]*?)<\/template>/, (template, content: string) => {
    const released: string[] = [];
    const rest = content.replace(/[ \t]*<link\b[^>]*\sdata-themes="([^"]*)"[^>]*>\n?/g, (tag, designs: string) => {
      if (!designs.split(' ').includes(theme)) return tag;
      released.push(tag.trim());
      return '';
    });
    return released.length ? `${released.join('\n')}\n<template id="theme-styles">${rest}</template>` : template;
  });
}

/** The account's own choice, otherwise [requested], the browser's language: i18n.js picks the same one then, and
 * the page does not load a second dictionary. */
async function currentLang(
  k: ProfileContext,
  requested: string,
  userId?: number,
): Promise<{ lang: string; own: boolean }> {
  if (!userId) return { lang: requested, own: false };
  // A read error goes to startPageHtml(), which then serves the file unchanged.
  const language = String((await k.settings.userSettings(userId)).language ?? '');
  return LANGS.includes(language) ? { lang: language, own: true } : { lang: requested, own: false };
}

// Theme and language already in the HTML.
/** The theme sits in the server-rendered <html data-theme>; without invalidation it would
 * keep the old one until restart. */
export async function setGlobalTheme(k: ProfileContext, theme: string): Promise<void> {
  await k.settings.setGlobalValue('app_theme', theme);
  forgetTheme();
}

export async function startPageHtml(k: ProfileContext, userId?: number, requested: Language = 'en'): Promise<string> {
  const html = await readIndex(k.config.production);
  try {
    const theme = await currentTheme(k, userId);
    let out = /<html[^>]*\sdata-theme=/i.test(html)
      ? html.replace(/(<html[^>]*\sdata-theme=")[^"]*(")/i, `$1${theme}$2`)
      : html.replace(/<html\b/i, `<html data-theme="${theme}"`);
    out = releaseThemeStyles(out, theme);

    // Switched off, the page removes an installed worker instead of registering it (offline-start.js).
    if (!k.config.serviceWorker) out = out.replace(/<html\b/i, '<html data-sw="off"');

    // Without a session, the skeleton shows only the frame, no app tiles flashing first.
    if (userId == null) out = out.replace(/<html\b/i, '<html data-signed-out');

    // data-i18n-locale marks the tag so no script path needs guessing.
    const { lang, own } = await currentLang(k, requested, userId);
    // The account's choice for i18n.js on a device that has none stored yet, instead of the browser's.
    if (own) out = out.replace(/<html\b/i, `<html data-account-lang="${lang}"`);
    if (lang !== 'de') {
      out = out.replace(/(<script src="\/locales\/)[a-z]{2}(\.js)/i, `$1${lang}$2`);
      out = out.replace(/(<html[^>]*\slang=")[^"]*(")/i, `$1${lang}$2`);
    }

    out = insertPreloads(out, readPreloads(k.config.production), userId != null, lang);

    // No version in the shell every visitor gets: the "More" page asks /health, which names it to administrators.
    out = insertSourceLink(out, k.config.sourceUrl);
    return stampAssetsCached(out, WEB_DIR);
  } catch (_) {
    return html;
  }
}
