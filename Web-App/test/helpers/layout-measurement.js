/**
 * Measurements that run in the browser (as an expression for Runtime.evaluate): layout
 * and contrast of the visible UI, plus axe-core. Used by
 * test/helpers/ui-check.js.
 */
const fs = require('node:fs');
const path = require('node:path');

const AXE = fs.readFileSync(
  require.resolve('axe-core/axe.min.js', { paths: [path.join(__dirname, '..', '..')] }),
  'utf8',
);

/** The topmost open dialog (like topDialog() in dialogs.js), otherwise null. */
const TOPMOST = `(() => { let d = null, z = -Infinity;
  for (const el of document.querySelectorAll('.ovl[role=dialog]')) {
    const isOpen = el.classList.contains('open');
    const zi = parseInt(getComputedStyle(el).zIndex, 10) || 0;
    if (isOpen && zi >= z) { d = el; z = zi; } }
  return d; })()`;

/** The rule sets the UI is held to: WCAG 2.0 to 2.2 at A and AA, and axe's best practices. */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/** axe on the open page, all impact levels: “moderate” (heading order, landmarks) and “minor” are also
 * findings a review finds. Tagged runOnly switches on target-size (WCAG 2.2 AA, 24 px), which axe leaves
 * off by default. `region` only on a whole page: inside a dialog every node is outside a landmark. */
const AXE_RUN = `(async () => {
  if (!window.axe) { (0, eval)(${JSON.stringify(AXE)}); }
  const d = ${TOPMOST}; const root = d?.querySelector('.modal') || d || document;
  const r = await axe.run(root, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} },
    resultTypes: ['violations'], rules: { region: { enabled: root === document } } });
  return r.violations
    .flatMap(v => v.nodes.slice(0, 4).map(n => v.id + ': ' + n.target.join(' ') + (n.any?.[0]?.message ? ' — ' + n.any[0].message.slice(0, 90) : '')));
})()`;

/**
 * Layout: horizontal overflow, tap targets (phone ≥ 44 px, desktop ≥ 24 px),
 * overlapping controls, too narrow or obscured text blocks,
 * cut-off text without “…”, contrast of
 * text and placeholders (4.5:1, large 3:1) and of field borders and
 * icon buttons (3:1). Measured in the open dialog, otherwise on the page.
 * @param {boolean | number} phone
 */
const LAYOUT = phone => `(() => {
  const phone = ${phone ? 'true' : 'false'};
  const root = ${TOPMOST} || document.body;
  const rgba = (s) => { const c = String(s).match(/color\\(srgb ([^)]+)\\)/);
    if (c) { const [r, g, b, a = 1] = c[1].replace('/', ' ').split(/\\s+/).filter(Boolean).map(Number); return { r: r * 255, g: g * 255, b: b * 255, a }; }
    const m = String(s).match(/rgba?\\(([^)]+)\\)/); if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const hell = (f) => 0.2126 * lin(f.r) + 0.7152 * lin(f.g) + 0.0722 * lin(f.b);
  const over = (o, u) => ({ r: o.r * o.a + u.r * (1 - o.a), g: o.g * o.a + u.g * (1 - o.a), b: o.b * o.a + u.b * (1 - o.a), a: 1 });
  const kontrast = (v, h) => { const [a, b] = [hell(v), hell(h)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
  const deckkraft = (e) => { let o = 1; for (let x = e; x; x = x.parentElement) o *= +getComputedStyle(x).opacity; return o; };
  const visible = (e) => { const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(e); if (s.visibility === 'hidden' || s.display === 'none') return false;
    return !e.closest('[hidden], [inert], [aria-hidden="true"], details:not([open]) > :not(summary)') && deckkraft(e) > 0.1; };
  const reason = (e) => { const schichten = [];
    for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x);
      if (s.backgroundImage !== 'none' && !s.backgroundImage.startsWith('url')) return null;
      const f = rgba(s.backgroundColor); if (f && f.a > 0) { schichten.push(f); if (f.a >= 1) break; } }
    let g = { r: 255, g: 255, b: 255, a: 1 }; for (const f of schichten.reverse()) g = over(f, g); return g; };
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].slice(0, 2).map(c => '.' + c).join('')
    + ((e.textContent || e.getAttribute('aria-label') || '').trim() ? ' „' + (e.textContent.trim() || e.getAttribute('aria-label')).replace(/\\s+/g, ' ').slice(0, 24) + '“' : '');
  // Own layer: fixed, sticky or absolute with z-index (dropdowns lie over the page).
  const fest = (e) => { for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.position === 'fixed' || s.position === 'sticky' || (s.position === 'absolute' && s.zIndex !== 'auto')) return x; } return null; };
  const findings = [];

  // 1. Horizontal overflow: the page itself, and elements past the window edge
  //    (even when an ancestor clips them — then a piece is missing). Only
  //    scroll areas may be wider.
  const width = document.documentElement.clientWidth;
  const rollt = (e) => { for (let x = e.parentElement; x; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowX)) return true; return false; };
  const closed = [...root.querySelectorAll('*')].filter(e => { const r = e.getBoundingClientRect();
    return r.width > 2 && (r.right > width + 1 || r.left < -1) && visible(e) && !rollt(e); });
  if (document.documentElement.scrollWidth > width + 1 || closed.length)
  {
    // First what reaches out furthest in the flow: it widens the page; fixed bars merely follow.
    const right = (e) => e.getBoundingClientRect().right;
    const zieher = closed.filter(e => !fest(e)).sort((a, b) => right(b) - right(a));
    const list = [...zieher.slice(0, 2), ...closed.filter(e => !zieher.slice(0, 2).includes(e)).slice(0, 3 - Math.min(2, zieher.length))];
    // If nothing visible reaches out, a hidden element widens the page: name the outermost.
    let outer = null;
    if (!zieher.length) for (const e of document.body.querySelectorAll('*')) { const r = e.getBoundingClientRect(); if (r.width > 0 && r.right > width + 1 && !fest(e) && !rollt(e) && (!outer || r.right > outer.r)) outer = { e, r: r.right }; }
    const verborgen = outer ? '; verborgen: ' + name(outer.e) + ' bis ' + Math.round(outer.r) + ' px' : '';
    // The tab bar is fixed and can widen the window itself: then add its size.
    const bar = list.find(e => e.matches('nav:not(.settings-nav)'));
    const ls = bar && getComputedStyle(bar);
    const tabs = bar ? [...bar.querySelectorAll('.ntab')].filter(visible) : [];
    const measures = bar ? '; Leiste ' + Math.round(bar.getBoundingClientRect().width) + ' px, Schrift ' + ls.fontSize + ', ' + ls.flexWrap + ', ' + tabs.length + ' Reiter je ' + (tabs[0] ? getComputedStyle(tabs[0]).flexBasis : '?') + ' (' + tabs.map(r => Math.round(r.getBoundingClientRect().width)).join('/') + ')' : '';
    findings.push('Überlauf ' + Math.max(0, document.documentElement.scrollWidth - width) + ' px (Fenster ' + innerWidth + ', Seite ' + width + '): ' + list.map(name).join(', ') + verborgen + measures);
  }

  // 2. Controls: tap targets and overlap.
  const SEL = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [tabindex]:not([tabindex="-1"])';
  const targets = [...root.querySelectorAll(SEL)].filter(e => {
    if (e.closest('.ovl:not(.open)') || e.matches('.skip-link, .skip-list:not(:focus), [disabled]')) return false;
    if (e.matches('input') && e.closest('label')) return visible(e.closest('label'));
    return visible(e);
  }).map(e => {
    // A tile's title button stretches over the tile (::after): the tile is what the finger hits.
    const flaeche = e.matches('input') && e.closest('label') ? e.closest('label') : e.matches('.tile-open') ? e.closest('.sc, .part-card, .man-tile') : e;
    return { e, flaeche, r: flaeche.getBoundingClientRect() };
  });
  const eindeutig = [...new Map(targets.map(z => [z.flaeche, z])).values()];
  // Phone 44 px (own rule), desktop 24 px (WCAG 2.5.8).
  const MIN = phone ? 43.5 : 23.5;
  for (const z of eindeutig) {
    // A link inside running text is exempt (WCAG 2.5.8, exception “inline”).
    if (z.e.matches('a') && [...z.e.parentElement.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    if (z.r.width < MIN || z.r.height < MIN) findings.push('Tippziel ' + Math.round(z.r.width) + '×' + Math.round(z.r.height) + ': ' + name(z.flaeche));
  }
  for (let i = 0; i < eindeutig.length; i++) for (let k = i + 1; k < eindeutig.length; k++) {
    const a = eindeutig[i], b = eindeutig[k];
    if (a.flaeche.contains(b.flaeche) || b.flaeche.contains(a.flaeche) || fest(a.flaeche) !== fest(b.flaeche)) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 1 && y > 1) findings.push('Überlappung ' + Math.round(x) + '×' + Math.round(y) + ': ' + name(a.flaeche) + ' / ' + name(b.flaeche));
  }

  // 3. Clipped text without an ellipsis, 4. contrast.
  for (const e of root.querySelectorAll('*')) {
    if (!visible(e) || e.closest('svg, img, canvas, video, .color-dot, [data-color-hex], .image-ph, .skeleton, .vh')) continue;
    const text = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    const s = getComputedStyle(e);
    // A 1-px box with overflow hidden is text kept for screen readers only (like .vh), not cut off.
    if (text && e.scrollWidth > e.clientWidth + 1 && /hidden|clip/.test(s.overflowX) && s.textOverflow !== 'ellipsis' && e.getBoundingClientRect().width > 1)
      findings.push('abgeschnitten: ' + name(e));
    const ph = e.matches('input[placeholder]:placeholder-shown, textarea[placeholder]:placeholder-shown');
    // Disabled controls are exempt from the contrast rule (WCAG 1.4.3).
    if ((!text && !ph) || e.closest(':disabled, [aria-disabled="true"]')) continue;
    const g = reason(e); if (!g) continue;
    const farbe = ph ? getComputedStyle(e, '::placeholder').color : s.color;
    const front = rgba(farbe); if (!front) continue;
    const k = kontrast(over({ ...front, a: front.a * deckkraft(e) }, g), g);
    const gross = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && +s.fontWeight >= 700);
    if (k < (gross && !ph ? 3 : 4.5) - 0.005) findings.push('Kontrast ' + k.toFixed(2) + ':1' + (ph ? ' (Platzhalter)' : '') + ': ' + name(e));
  }
  // 5. Non-text contrast (WCAG 1.4.11): a form field needs a boundary
  //    with 3:1 to its surroundings — border or own fill. A button with only
  //    an icon needs 3:1 for the icon.
  const umgebung = (e) => reason(e.parentElement);
  const feld = 'input:not([type=hidden]):not([type=file]):not([type=range]):not([type=color]), select, textarea';
  for (const e of root.querySelectorAll(feld + ', [role=switch]')) {
    if (!visible(e) || e.closest(':disabled, [aria-disabled="true"], .file-hidden') || e.matches('.file-hidden')) continue;
    const s = getComputedStyle(e);
    if ((e.type === 'checkbox' || e.type === 'radio') && s.appearance !== 'none') continue;   // gezeichnet vom Browser
    const u = umgebung(e); if (!u) continue;
    const fuell = rgba(s.backgroundColor);
    let best = fuell && fuell.a > 0 ? kontrast(over(fuell, u), u) : 1;
    // A drawn checkbox (appearance: none, gradient layers) has its boundary in the image.
    for (const f of s.backgroundImage.match(/(rgba?|color)\\([^)]*\\)/g) || []) { const c = rgba(f); if (c && c.a > 0) best = Math.max(best, kontrast(over(c, u), u)); }
    if (e.matches(':focus') && s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1) {
      const o = rgba(s.outlineColor); if (o && o.a > 0) best = Math.max(best, kontrast(over(o, u), u));
    }
    for (const page of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(s['border' + page + 'Width']) < 1 || s['border' + page + 'Style'] === 'none') continue;
      const r = rgba(s['border' + page + 'Color']); if (r && r.a > 0) best = Math.max(best, kontrast(over(r, u), u));
    }
    if (best < 2.995) findings.push('Feldgrenze ' + best.toFixed(2) + ':1: ' + name(e));
  }
  for (const z of eindeutig) {
    const e = z.e;
    if (!e.matches('button, [role=button]') || (e.textContent || '').trim() || !e.querySelector('svg')) continue;
    const g = reason(e); if (!g) continue;
    const ic = rgba(getComputedStyle(e.querySelector('svg')).color); if (!ic) continue;
    const k = kontrast(over({ ...ic, a: ic.a * deckkraft(e) }, g), g);
    if (k < 2.995) findings.push('Sinnbild ' + k.toFixed(2) + ':1: ' + name(e));
  }
  // 6. Button boundary: a button stands out from its surroundings with border or
  //    fill at 3:1. Segments of a group (view, collection choice, period) count
  //    via the group's border; their active state is measured under 7.
  const limit = (e) => { const s = getComputedStyle(e), u = umgebung(e); if (!u) return null;
    const f = rgba(s.backgroundColor); let best = f && f.a > 0 ? kontrast(over(f, u), u) : 1;
    for (const page of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(s['border' + page + 'Width']) < 1 || s['border' + page + 'Style'] === 'none') continue;
      const r = rgba(s['border' + page + 'Color']); if (r && r.a > 0) best = Math.max(best, kontrast(over(r, u), u)); }
    return best; };
  const KNOPF = '.btn, .period-btn:not(.period-choice > *), .ubadge-button, .v-btn, .vtgl, .period-choice, .collection-choice';
  for (const e of root.querySelectorAll(KNOPF)) {
    if (!visible(e) || e.closest(':disabled, [aria-disabled="true"]') || e.matches(':disabled')) continue;
    const k = limit(e); if (k === null) continue;
    if (k < 2.995) findings.push('Knopfgrenze ' + k.toFixed(2) + ':1: ' + name(e));
  }
  // 7. Active state: the active element differs from the inactive
  //    neighbour by 3:1 — fill against fill or as a border (≥ 2 px)
  //    against the surface it lies on.
  const AKTIV = '.vb.active, .collection-choice [aria-current="page"], .period-btn.active, .ntab.active, .settings-nav a[aria-current]';
  for (const e of root.querySelectorAll(AKTIV)) {
    if (!visible(e)) continue;
    const nachbar = [...e.parentElement.children].find(x => x !== e && x.tagName === e.tagName && !x.matches(AKTIV) && visible(x));
    if (!nachbar) continue;
    const u = umgebung(e); if (!u) continue;
    const fa = rgba(getComputedStyle(e).backgroundColor), fi = rgba(getComputedStyle(nachbar).backgroundColor);
    const a = fa && fa.a > 0 ? over(fa, u) : u, i = fi && fi.a > 0 ? over(fi, u) : u;
    let best = kontrast(a, i);
    const s = getComputedStyle(e);
    for (const page of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(s['border' + page + 'Width']) < 1.9 || s['border' + page + 'Style'] === 'none') continue;
      const r = rgba(s['border' + page + 'Color']); if (r && r.a > 0) best = Math.max(best, kontrast(over(r, u), i));
    }
    if (best < 2.995) findings.push('aktiver Zustand ' + best.toFixed(2) + ':1: ' + name(e));
  }
  // 8. Narrow text: a text block that neighbours squeeze below 40 px
  //    stands letter by letter in a column. It reaches out nowhere,
  //    so the overflow check does not see it. 0 px wide counts too.
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), zeilenText = [];
  for (let n = texts.nextNode(); n; n = texts.nextNode()) {
    const e = n.parentElement, chars = n.textContent.replace(/s+/g, '').length;
    if (chars < 4 || !e || e.closest('svg, script, style, .vh, [hidden], [aria-hidden="true"], .ovl:not(.open), details:not([open]) > :not(summary)')) continue;
    const s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden' || deckkraft(e) <= 0.1 || !e.getClientRects().length) continue;
    const box = e.getBoundingClientRect();
    if (box.width <= 1 && /hidden|clip/.test(s.overflow)) continue;   // absichtlich versteckt (Vorleser)
    zeilenText.push({ n, e });
    const b = document.createRange(); b.selectNodeContents(n);
    const r = b.getBoundingClientRect(), lines = new Set([...b.getClientRects()].map(x => Math.round(x.top))).size;
    const lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2;
    if ((r.width < 40 && r.height > 2.5 * lh) || (lines > 2 && chars / lines < 3))
      findings.push('schmal ' + Math.round(box.width) + ' px, ' + lines + ' Zeilen: ' + name(e));
  }
  // 10. Clipped by an ancestor: a text line reaches past a box with
  //     overflow hidden/clip, or sideways out of a dialog (which scrolls only
  //     vertically) — a piece is missing there (“Marktp…” without “…”).
  const kappt = (e) => { for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) {
    const o = getComputedStyle(x).overflowX; if (o === 'hidden' || o === 'clip') return x; if (o !== 'visible') return x.matches('.modal') ? x : null; } return null; };
  for (const { n, e } of zeilenText) {
    if (!visible(e) || getComputedStyle(e).textOverflow === 'ellipsis') continue;
    const k = kappt(e); if (!k) continue;
    const kr = k.getBoundingClientRect(), b = document.createRange(); b.selectNodeContents(n);
    const r = b.getBoundingClientRect();
    if (r.width > 1 && (r.right > kr.right + 2 || r.left < kr.left - 2)) findings.push('abgeschnitten (Rahmen): ' + name(e));
  }
  //     Likewise a chart label running past the drawing area (top or bottom too).
  for (const e of root.querySelectorAll('svg text')) {
    const r = e.getBoundingClientRect(), f = e.ownerSVGElement?.getBoundingClientRect();
    if (!f || r.width < 1 || getComputedStyle(e).visibility === 'hidden' || deckkraft(e) <= 0.1) continue;
    if (r.left < f.left - 2 || r.right > f.right + 2 || r.top < f.top - 2 || r.bottom > f.bottom + 2) findings.push('abgeschnitten (Diagramm): ' + name(e));
  }
  // 9. Covered: an overlaid button (position: absolute) lies on
  //    a text line in the page flow — the text is not readable there.
  //    Opened menus and messages (#toasts) lie over the page on purpose.
  const absolut = (e) => { for (let x = e; x; x = x.parentElement) { const p = getComputedStyle(x).position; if (p === 'absolute') return true; if (p === 'fixed' || p === 'sticky') return false; } return false; };
  const darueber = eindeutig.filter(z => absolut(z.flaeche) && !z.flaeche.closest('.import-toggle, #umenu-pop, [role=menu], [role=listbox], #toasts'));
  for (const { n, e } of zeilenText) {
    if (absolut(e) || fest(e) || !visible(e)) continue;
    const b = document.createRange(); b.selectNodeContents(n);
    for (const z of darueber) for (const r of b.getClientRects()) {
      if (z.flaeche.contains(e)) continue;
      const x = Math.min(r.right, z.r.right) - Math.max(r.left, z.r.left), y = Math.min(r.bottom, z.r.bottom) - Math.max(r.top, z.r.top);
      if (x > 2 && y > 2) findings.push('verdeckt ' + Math.round(x) + '×' + Math.round(y) + ': ' + name(e) + ' unter ' + name(z.flaeche));
    }
  }
  // 11. Word breaks in controls: nobody reads “Woch|e” as “Woche”.
  //     Measured only without hyphenation (hyphens: auto adds a dash but needs
  //     a dictionary the CI Chrome lacks). A soft hyphen separates two words.
  const BEDIEN = 'button, [role=button], [role=tab], summary, .btn, .period-btn, .vb, .ntab, label.btn';
  for (const k of root.querySelectorAll(BEDIEN)) {
    if (!visible(k) || k.closest('svg')) continue;
    const gang = document.createTreeWalker(k, NodeFilter.SHOW_TEXT);
    for (let n = gang.nextNode(); n; n = gang.nextNode()) {
      if (n.parentElement.closest('.vh, [hidden], [aria-hidden="true"]') || getComputedStyle(n.parentElement).hyphens === 'auto') continue;
      for (const m of n.textContent.matchAll(/[\\p{L}\\p{N}]+/gu)) {
        // Line count per longer prefix of the word: where it jumps, a piece begins.
        const lines = (k) => { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + k);
          return new Set([...r.getClientRects()].filter(x => x.width > 0).map(x => Math.round(x.top / 4))).size; };
        const pieces = [];
        for (let k = 1, prior = 0; k <= m[0].length; k++) { const z = lines(k); if (z > prior) pieces.push(1); else pieces[pieces.length - 1]++; prior = z; }
        if (pieces.length > 1)
          findings.push('Wortbruch „' + m[0] + '“ (' + pieces.join('|') + '): ' + name(k));
      }
    }
  }
  // 12. Chart: the drawing area (data-surface, in viewBox units) keeps
  //     at least half the width, otherwise hardly any curve remains beside the axes.
  for (const svg of root.querySelectorAll('svg[data-surface]')) {
    if (!visible(svg)) continue;
    const px = +svg.dataset.surface * svg.getBoundingClientRect().width / (svg.viewBox.baseVal.width || 1);
    if (px < Math.min(160, svg.getBoundingClientRect().width * 0.5)) findings.push('schmal (Diagramm) ' + Math.round(px) + ' px Kurve: ' + name(svg));
  }
  // 13. List filter: the chosen entry fits completely (the browser
  //     cuts it without “…”, and “Alle Zuständ” does not say what is filtered).
  const leinwand = document.createElement('canvas').getContext('2d');
  for (const e of root.querySelectorAll(':is(.filter-row, .filter-bar) select')) {
    if (!visible(e) || e.multiple || e.size > 1) continue;
    const s = getComputedStyle(e), text = e.selectedOptions[0]?.textContent.trim() || '';
    leinwand.font = s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily;
    const platz = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - (s.appearance === 'none' ? 0 : 18);
    if (text && leinwand.measureText(text).width > platz + 1) findings.push('Auswahl gekürzt „' + text.slice(0, 24) + '“: ' + name(e));
  }
  return [...new Set(findings)];
})()`;

/**
 * Keyboard in the open dialog: every control must be reachable via Tab,
 * and every click surface (data-click) must be able to take the focus.
 * VORBEREITEN marks the targets and returns their number; afterwards the
 * test presses Tab and asks BESUCHT where the focus stands.
 */
const TAB_PREPARE = `(() => {
  const d = ${TOPMOST}; if (!d) return null;
  const SEL = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';
  const bereit = (e) => !e.disabled && !e.closest('[inert], [hidden]') &&
    (e.matches('.file-hidden') ? e.parentElement.checkVisibility() : e.checkVisibility({ visibilityProperty: true }));
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].slice(0, 2).map(c => '.' + c).join('')
    + ' „' + (e.textContent.trim() || e.getAttribute('aria-label') || e.getAttribute('data-click') || '').replace(/s+/g, ' ').slice(0, 24) + '“';
  const findings = [];
  for (const e of d.querySelectorAll('[data-click]'))
    if (bereit(e) && !e.closest(SEL) && !e.closest('label')) findings.push('Klickfläche ohne Tastatur: ' + name(e));
  // A button label (choose file) needs a field that can take the focus.
  for (const l of d.querySelectorAll('label.btn'))
    if (l.checkVisibility() && (!l.control || !l.control.checkVisibility())) findings.push('Knopf ohne Tastatur: ' + name(l));
  let n = 0;
  for (const e of d.querySelectorAll(SEL)) {
    if (!bereit(e)) continue;
    // An option group is ONE tab stop.
    const group = e.type === 'radio' && e.name ? d.querySelector('input[type=radio][name="' + e.name + '"][data-tabprobe]') : null;
    e.dataset.tabprobe = group ? group.dataset.tabprobe : String(n++);
    e.dataset.tabname = name(e);
  }
  const f = d.firstElementChild || d; if (!f.hasAttribute('tabindex')) f.setAttribute('tabindex', '-1'); f.focus();
  return { n, findings };
})()`;
const TAB_STATE = `(() => { const a = document.activeElement, d = ${TOPMOST};
  return { id: a?.dataset?.tabprobe ?? null, inside: !!d && d.contains(a),
           where: a ? a.tagName.toLowerCase() + (a.id ? '#' + a.id : '') : '' }; })()`;
const TAB_MISSING = (
  /** @type {string[]} */ visited,
) => `(() => { const b = new Set(${JSON.stringify(visited)}); const result = [];
  for (const e of document.querySelectorAll('[data-tabprobe]')) { if (!b.has(e.dataset.tabprobe)) result.push(e.dataset.tabname); delete e.dataset.tabprobe; delete e.dataset.tabname; }
  return [...new Set(result)]; })()`;

/** Presses Tab until every target had its turn once; a date field takes one Tab per part.
 * @param {import('./app-browser').App['b']} b */
async function tabCheck(b) {
  const v = await b.evaluate(TAB_PREPARE);
  if (!v) return [];
  /** @type {string[]} */
  const findings = [...v.findings];
  /** @type {string[]} */
  const visited = [];
  for (let i = 0; i < 3 * v.n + 6 && new Set(visited).size < v.n; i++) {
    await b.tab('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    const st = await b.evaluate(TAB_STATE);
    if (!st.inside) findings.push('Fokus verlässt den Dialog (auf ' + st.where + ')');
    if (st.id !== null) visited.push(st.id);
  }
  for (const f of await b.evaluate(TAB_MISSING(visited))) findings.push('nicht per Tab erreichbar: ' + f);
  return [...new Set(findings)];
}

module.exports = { AXE, AXE_RUN, LAYOUT, tabCheck };
