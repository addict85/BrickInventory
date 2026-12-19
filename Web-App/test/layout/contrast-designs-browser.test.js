/**
 * Contrast in all six designs, light and dark: every text that occurs in
 * collection and finances (set number, year, date, price, gain,
 * loss, key figure, subline, group header, badges, base line), plus the
 * role chips of the account administration with their X, has at least 4.5:1
 * on its real background. Measured in Chrome with the …
 *
 * Counter-checks (measured on 03.11.2026; C on 16.11.2026):
 *   A  in themes/noppe.css --b600 of the light variant not overridden →
 *      red: “noppe light: set number in the table 4.44:1” (likewise hochglanz)
 *   B  --profit not overridden there → red: “noppe light: gain in the
 *      table 4.43:1” (likewise hochglanz)
 *   C  .chip-remove with color:var(--mut) instead of inherit → red: “classic light: X on the
 *      role chip 4.03:1”
 *   D  (30.11.2026, muted text on page and card added) styles.css classic light --mut:var(--s400)
 *      instead of --s500 → red: every muted sample of “classic hell” (2.45:1)
 *   E  (06.12.2026, setup check added) .es-row.optional .es-value with --a500 instead of --a-text → red:
 *      “classic hell: optionaler Schritt der Einrichtungsprüfung” (2.05:1; brick 1.8:1)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const STILE = [
  'vendor/fonts/fonts.css',
  'tokens.css',
  'styles.css',
  'themes/brick.css',
  'themes/werkbank.css',
  'themes/farbfaecher.css',
  'themes/noppe.css',
  'themes/hochglanz.css',
];
const DESIGNS = ['classic', 'brick', 'werkbank', 'farbfaecher', 'noppe', 'hochglanz'];

const { chrome } = require('../helpers/app-browser');

/** The building blocks as they appear in collection and finances; `n` is the prefix of the name.
 * @param {string} n
 */
function section(n) {
  return `
  <div class="tw"><table class="dt dt-fin"><thead><tr><th data-k="${n}: Tabellenkopf">Einstand</th></tr></thead><tbody><tr>
    <td><span class="number-small" data-k="${n}: Setnummer in der Tabelle">10294-1</span></td>
    <td class="fin-name">Titanic <span class="fin-year" data-k="${n}: Jahr in der Tabelle">2021</span></td>
    <td class="fin-date" data-k="${n}: Datum in der Tabelle">01.06.2026</td>
    <td class="fin-guv"><span class="pnl-pos" data-k="${n}: Gewinn in der Tabelle">+4,8 %</span></td>
    <td class="fin-guv"><span class="pnl-neg" data-k="${n}: Verlust in der Tabelle">−6,9 %</span></td>
    <td class="fin-value price-total" data-k="${n}: Marktwert in der Tabelle">712,40 €</td>
    <td><span class="pnl-gift" data-k="${n}: Geschenk">Geschenk</span></td>
  </tr></tbody></table><p class="fin-footnote" data-k="${n}: Fussnote">Der Marktwert enthält …</p></div>
  <div class="fgrid">
    <div class="fstat"><div class="flbl" data-k="${n}: Kartenkopf">Einstand</div><div class="fval" data-k="${n}: Kennzahl">1.529,98 €</div><div class="fsub" data-k="${n}: Kartenunterzeile">Summe der Kaufpreise</div></div>
    <div class="fstat hi"><div class="flbl" data-k="${n}: Kopf der Hervorhebung">Marktwert</div><div class="fval" data-k="${n}: Kennzahl der Hervorhebung">1.863,90 €</div><div class="fsub" data-k="${n}: Unterzeile der Hervorhebung">Zum mittleren BrickLink-Preis</div></div>
  </div>
  <p class="fin-basis"><strong data-k="${n}: Basiszeile fett">Gerechnet über 4 von 9 Positionen.</strong> <span data-k="${n}: Basiszeile">5 Positionen ohne Marktpreis nicht gerechnet</span></p>
  <div id="gallery"><div class="sgrid"><div class="sc"><div class="scb">
    <div class="snum" data-k="${n}: Setnummer der Kachel">10294-1</div>
    <div class="smeta"><span class="smeta-text" data-k="${n}: Jahr und Thema">2021 · Icons</span>
      <div class="sbadges"><span class="parts-number" data-k="${n}: Teilezahl">9.092 Teile</span><span class="ibadge owned-badge" data-k="${n}: In Sammlung">In Sammlung</span></div></div>
    <div class="price-badge"><span class="price-kind" data-k="${n}: Preisart">Marktpreis</span><span class="price" data-k="${n}: Preis der Kachel">712,40 €</span><span class="price-pnl"><span class="pnl-pos" data-k="${n}: Gewinn der Kachel">+4,8 %</span></span></div>
    <div class="tile-date" data-k="${n}: Kaufdatum der Kachel">Gekauft 01.06.2026</div>
  </div></div></div></div>
  <div class="parts-group"><div class="group-hd"><span class="group-title" data-k="${n}: Gruppentitel">Manuell erfasste Teile</span><span class="group-sub" data-k="${n}: Gruppenzahl">1 Sorte</span></div></div>
  <div class="brick-stats"><div class="bstat bstat-slate"><div class="bstat-l" data-k="${n}: Statistik-Etikett">Sets</div><div class="bstat-v" data-k="${n}: Statistik-Wert">4</div></div></div>
  <button class="period-btn" data-k="${n}: Zeitraum-Knopf">Woche</button>
  <p class="ptitle-sub" data-k="${n}: gedämpfte Unterzeile auf der Seite">Was deine Sammlung gekostet hat</p>
  <p class="text-mut" data-k="${n}: gedämpfter Text auf der Seite">Noch keine Gutscheine</p>
  <div class="ssec"><p class="hint-paragraph" data-k="${n}: Hinweis in der Karte">Öffnet Toppreise.ch</p><small class="umenu-sub" data-k="${n}: Kleintext in der Karte">Für alle Konten</small></div>
  <section class="more-group"><h2 class="more-title" data-k="${n}: Gruppentitel auf Mehr">Werkzeuge</h2></section>
  <ul class="es-list"><li class="es-row optional"><span class="es-dot"></span><span>HTTPS</span><span class="es-value" data-k="${n}: optionaler Schritt der Einrichtungsprüfung">optional, nicht eingerichtet</span></li>
    <li class="es-row missing"><span class="es-dot"></span><span>Datenbank</span><span class="es-value" data-k="${n}: fehlender Schritt der Einrichtungsprüfung">fehlt</span></li></ul>
  <div class="roles-cell"><span class="rb rv role-chip" data-k="${n}: Rollen-Chip Administrator">Administrator<button type="button" class="chip-remove" data-k="${n}: X am Rollen-Chip">×</button></span><span class="rb ru" data-k="${n}: Rollen-Chip Standard">Standard</span></div>`;
}

function testPage() {
  const css = STILE.map(s => `<link rel="stylesheet" href="file://${path.join(PUBLIC, s)}">`).join('\n');
  const parts = [];
  for (const d of DESIGNS)
    for (const dark of d === 'werkbank' ? [true] : [false, true])
      parts.push(
        `<section data-theme="${d}"${dark ? ' data-dark' : ''} style="background:var(--bg);padding:8px"><div id="app" style="display:block">${section(`${d} ${dark ? 'dark' : 'hell'}`)}</div></section>`,
      );
  return `<!doctype html><html lang="de"><head><meta charset="utf-8">${css}
<style>*{transition:none!important;animation:none!important}</style></head><body>${parts.join('\n')}
<pre id="ergebnis"></pre>
<script>
function rgba(s){ const v=(s.match(/[\\d.]+/g)||[]).map(Number); return v.length<4?[...v,1]:v; }
function lum([r,g,b]){ const f=c=>{c/=255;return c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4)}; return .2126*f(r)+.7152*f(g)+.0722*f(b); }
/** Grund: deckende Flächen von innen nach aussen, halbdurchsichtige darüber gemischt. */
function reason(el){ const schichten=[]; for(let e=el;e;e=e.parentElement){ const b=rgba(getComputedStyle(e).backgroundColor); if(b[3]>0){ schichten.push(b); if(b[3]>=1) break; } }
  let farbe=[255,255,255]; for(const s of schichten.reverse()) farbe=farbe.map((c,i)=>c*(1-s[3])+s[i]*s[3]); return farbe; }
window.addEventListener('load', () => document.fonts.ready.then(() => {
  const values = [...document.querySelectorAll('[data-k]')].map(el => {
    const f = rgba(getComputedStyle(el).color), g = reason(el);
    const front = f.slice(0,3).map((c,i)=>c*f[3]+g[i]*(1-f[3]));
    const a = lum(front), b = lum(g);
    return { name: el.dataset.k, wert: Math.round(((Math.max(a,b)+.05)/(Math.min(a,b)+.05))*100)/100 };
  });
  document.getElementById('ergebnis').textContent = 'ERGEBNIS' + JSON.stringify(values) + 'ENDE';
}));
</script></body></html>`;
}

test('contrast in all themes, light and dark', t => {
  const bin = chrome();
  if (!bin) {
    t.skip('no Chrome found');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrast-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'seite.html');
  fs.writeFileSync(file, testPage());
  const dom = execFileSync(
    bin,
    [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--allow-file-access-from-files',
      '--window-size=1200,800',
      '--virtual-time-budget=3000',
      '--dump-dom',
      `file://${file}`,
    ],
    { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const m = /ERGEBNIS(.*?)ENDE/s.exec(dom);
  assert.ok(m, 'The test page wrote no result');
  const values = JSON.parse((m[1] ?? '').replace(/&quot;/g, '"'));
  assert.equal(values.length, 11 * 40, `${values.length} measurements — is a design or a building block missing?`);
  assert.deepEqual(
    values
      .filter((/** @type {{ wert: number; }} */ k) => k.wert < 4.5)
      .map((/** @type {{ name: unknown, wert: unknown }} */ k) => `${k.name} ${k.wert}:1`),
    [],
  );
});
