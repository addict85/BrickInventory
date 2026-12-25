/**
 * 320 px and 200 % font (browser setting, Page.setFontSizes): every view
 * in all six themes, light and dark — no overflow, nothing cut off,
 * no overlap, whole labels in the bottom bar (@serial: Chrome).
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  import menu again without flex 1 1 100 % in the narrow content → red: „Sammlung“,
 *      „Teile“, „Minifiguren“, „Import-Menü“ and others (brick: overflow 5 px)
 *   B  storage location field not across the whole row → red: „Sicht lagerorte“ (tap target 28 px)
 *   C  (measured) .mfooter without flex-wrap → red: „Merkposten übernehmen“ (word break in „Zur Sammlung
 *      hinzufügen“, „Abbrechen“ cut off)
 *   D  (measured) .catalog-detail-row without flex-wrap → red: „Katalog-Detail“ (word break „Merkliste“)
 *   E  (measured) .m-alert-fold > summary without flex-wrap → red: „Set-Detail“ (#m-alert-summary cut off)
 *   F  (measured) .dialog-footer without flex-wrap, run with a Chrome that has no hyphenation dictionaries
 *      (as Google Chrome on the runner; Chrome for Testing ships them) → red: „Passwort setzen (Verwaltung)“
 *      (#rpw-v-rule and „Speichern“ cut off)
 */
require('../helpers/ui-check').checkLargeFont('browser');
