# Interface

*[Deutsch](frontend.de.md) · English*

Structure, layers and life cycle of a view of the web interface. Why it stays JavaScript:
[ADR 0001](adr/0001-frontend-stays-javascript.md). The layers of the server:
[architecture.md](architecture.md).


The interface is one page (`index.html`) with one bundle (plus the guest page of a share,
`share.html`, with its own small bundle `js/share.bundle.js` from `js/share-main.js`; it loads the views
of the owner as the part `js/guest-app.js`, [sharing.md](sharing.md)). `public/` is only a source:
`scripts/build-frontend.js` (esbuild) builds the web root `dist/public/` — copies of all files from
`public/`, the pages from `views/` and from `public/js/main.js` the bundle `js/app.bundle.js` with
its chunks. The server serves only `dist/public/` (`WEB_DIR`). Outside the bundle run
only `theme-boot.js`, the core dictionaries `locales/<language>.js`, `pdfjs-boot.js` and
`logviewer.js`.

<a id="anmeldeseite"></a>
**Sign-in page and app.** `main.js` is now only the entry point of the sign-in (sign-in, passkey,
mandatory second factor, dispatcher). The app itself (shell, navigation, router, shared building blocks) is
the part `app` (`app-entry.js`); after sign-in `session.js` jumps to the target `showApp`, and
`targets.js` loads the part of a target itself. Every view is a part of its own with markup and
code (`gallery-entry.js`, `parts-entry.js` …, or its module directly): its module puts its template
with `mountView()` (`generic/templates.js`) in place of the empty placeholder in `index.html` before
binding to it; capture dialogs, preview, PDF viewer and takeover only at the first
opening (`registerCapture` in `components/components.js`). Whoever must fill something after mounting
(account and storage location choice, filters from the address, account section) listens to `templateMounted`. After
sign-in the sign-in form leaves the page (`parkLoginScreen`) and comes back at the end of the
session. The guest page includes the same templates via `guest-app.js`. With
`TEST_BUNDLE` jsdom gets the formerly static views right away (`jsdomEntry` in `scripts/build-frontend.js`);
the lazy loading itself is checked by the browser tests on the delivered bundle.

<a id="woerterbuecher"></a>
**Dictionaries.** The page loads `public/locales/<language>.js` (classic script, `window.I18N_XX`)
blocking, only in the active language. Of it, only what the signed-out
pages need is delivered: `splitLocales()` in the build takes the keys from code and markup of the entry points
`main.js` and `share-main.js` (also `prefix.${…}`) and stores the rest as a chunk with a content hash
(`js/chunks/locale-<language>-<hash>.js`); `window.I18N_XX_REST` names it, and app as well as guest view
load it as the area `app` (`restOfLanguage` in `i18n.js`). The source stays one file per language. Texts of rarely opened parts lie per area and
language in `public/locales/<area>/<language>.js` (module, `export default { … }`; today `admin`,
`setup`, `vouchers`): esbuild turns every file into a chunk of its own, and `main.js` loads the
texts of a part before its modules (`withTexts`, `loadAreaTexts` in `i18n.js`); a
language change fetches the already loaded areas in the new language. The keys of
`<area>/de.js` define the area. `node scripts/generate/split-locales.js` moves them out of every
core file `<language>.js` into `<area>/<language>.js` (comments above an entry move along) —
a new language or a branch with the texts still in the core (such as `fr.js`, `it.js`) is thus split
with one run. `scripts/checks/check-locale-texts.js` keeps the split: every language has every
area file with exactly the keys of `de`, no core holds an area key; all
other text rules apply across core and areas together (`scripts/generate/locales.js` reads both).

`buildPage()` assembles `dist/public/index.html` and `share.html` from `views/index.html` and
`views/share.html`.
`views/index.html` is the frame (head, start skeleton, bar, order of the parts); every
line `<!-- include <view>/<part>.html -->` stands for a template, a tab or a dialog
per file, in the folder of the view that shows it (`views/gallery/set-detail.html`), shared ones in
`views/shell/`. A template that nothing includes aborts the build.

The layer of a module is its directory under `public/js/` (`TIERS` in
`scripts/build-frontend.js`); directly in `public/js/` there are only the entry points (`main.js`, the parts
`*-entry.js` such as `app-entry.js` and `admin-entry.js`, `share-main.js`, `guest-app.js`) and the classic scripts.

| Layer | Directory | Rule |
|---|---|---|
| Core | `core/` (`state.js`, `view-state.js`, `events.js` …), plus `public/i18n.js` | imports only core (`ui-core-imports-only-core`), so it knows no view either |
| Generic | `generic/` (`api.js`, `dom.js`, `format.js`, `dialogs.js` …) | without domain knowledge; knows no component (`ui-generic-imports-no-component`) and no view; `api.js` is the only way to the server; `actions.js` is only the dispatcher, domain handlers are registered by their module |
| Components | `components/` (`set-cards.js`, `finance-rows.js`, `trash.js` …) | shared domain building blocks without a tab of their own; know no view (`ui-core-imports-no-view`) |
| Views | `views/<view>/` (`gallery/`, `catalog/`, `admin/` …) | core, generic, components and modules of the own folder, no other view (`ui-view-to-view`) |

No module of a layer imports an entry point (`ui-no-entry-import`); the guest page
(`share-main.js`) takes only core and generic (`ui-share-page-no-app-view`), the views of the
owner only with `guest-app.js`, which no other module loads (`ui-app-no-guest-app`).

- **State:** shared state lives in `core/state-store.js` (variables with setters); it is
  read via `core/state.js`, which only passes on the live bindings. Only
  views, entry points and the three components that own a piece may write (`app-shell.js`,
  `login-panels.js`, `detail-fields.js`; `ui-state-writers`). A module's own state
  lives in a `viewState()` (`view-state.js`); loose module `let`s are forbidden by
  `biome/view-state.grit`. If another account signs in, the page reloads
  (`previousAccount` in `session.js`): no module state survives.
- **Handlers:** markup names actions only as `data-click`, `data-change` …;
  `registry.js` maps them (the CSP forbids inline handlers), and the build
  aborts if a name in the markup is registered nowhere.
- **Views among each other:** events (`events.js`), navigation hooks
  (`view-hooks.js`), jump targets (`targets.js`).
- **Lazy loading:** the bundle is an ES module; administration (`admin-entry.js`),
  setup (`setup-entry.js`), vouchers (`vouchers-entry.js`) and the barcode reader are loaded by
  `main.js` via `import()` as separate chunks (`js/chunks/`, name with content hash).
  `on-demand.js` loads a part when its view opens or a target/action needs it;
  the setup loads the sign-in page only on the check button, after sign-in
  only for administrators (wizard). jsdom knows no modules and gets a classic
  single script (`TEST_BUNDLE`), in which `import()` evaluates only when called.
  The markup of such parts too (settings and monitor tab of the administration,
  password dialog of the user administration, the two setup dialogs, the voucher tab)
  is not in `index.html`: the page keeps an empty placeholder,
  `views/<part>/markup.js` imports the template as text and fills it with
  `mountTemplate()` (`generic/templates.js`) before the modules of the part run. Other
  modules never access fields of such a part, but call its target after
  `viewReady()` (`sourceSettings`, `settingsPath`, `setupStatus` in `targets.js`) or
  listen to `templateMounted`; the router knows the section of the administration only as a
  path that the part reports to it (`reportSection`). Only markup
  included this way counts as own markup like that of the page (`core/static-markup.js`,
  `ui-static-markup-importers`); `templateHtml()` takes only the type `ViewTemplate` of an
  `.html` import.
- **Stylesheets:** `styles.css` and `mobile.css` each stay one source file. `scripts/split-styles.js`
  splits them in the build by selectors: whatever the sign-in page may need stays in `styles.css` and
  `mobile.css`; whatever only one part names goes to `css/<part>.css`, the rest to `css/app.css`
  (all minified). The links are in `<template class="part-styles">`; `core/part-styles.js`
  puts that of a part in front of the template when it loads, i.e. before the themes, and while it loads
  the view stays hidden. The guest page includes all of them directly.
- **Frame of a view:** the header (path, title with icon, subtitle) is described by the template with
  `data-page-head data-title=… data-sub=…`; `generic/page-head.js` draws it when mounting, and
  `pageTitle()` gives the title for header, window title and phone bar. Every view shows loading, empty and error
  via `components/view-frame.js` (`frameLoading`, `frameEmpty`, `frameFailed`).
- **Lists:** pages by the server's cursor (`cursor`, `next_cursor`; the guest by number), fetched by the one
  pager in `components/list-pager.js`: after a failed page what is there stays and a retry is offered;
  drawn via `components/windowed-rows.js` with at most 300 entries; `list-position.js`
  shows «120–180 of 20'000».
- **Size budget:** `scripts/checks/check-bundle-size.js` (in `npm run lint`) builds into a
  temporary directory and compares the gzip sizes of page, start JavaScript, all
  JavaScript of the sign-in page (at most 50 KB), largest chunk, dictionary remainder, guest page,
  stylesheets of the sign-in page (at most 25 KB) and largest dictionary with
  `scripts/checks/bundle-budget.json`.
- **Markup:** the tag `html` (escapes every value), only via `setHtml()`/`insertHtml()`
  into the page (`biome/ui-markup.grit`). Visibility via the `hidden` attribute,
  appearance via classes (`biome/ui-inline-style.grit`); only runtime values (width,
  colour from the catalogue) come via `data-width` & co. (`styles.js`).
- **Texts:** `t()` escapes inserted values, `tText()` does not (for `textContent`).
- **Testing:** jsdom tests via the real bundle (`test/helpers/ui.js`) or real
  modules (`moduleWindow()` in `test/helpers/bundle.js`), Chrome tests via
  `test/helpers/app-browser.js`.

## Life cycle of a view

A view goes through four steps; none needs the import of another view.

1. **Mounting:** the markup is in `index.html` (or comes via `mountTemplate()` with the
   chunk). On load the module registers its handlers (`registerActions`), its hooks
   (`registerView(name, { open, reload, reset, leave })`) and its subscriptions (`subscribe`).
2. **State:** `open` loads data into its own `viewState()`; whatever other views should see
   goes via a setter from `state-store.js`.
3. **Events:** `data-click` & co. run via `generic/actions.js` to the handler; whatever concerns others
   the view reports with `emit()` instead of calling them.
4. **Teardown:** `leave` stops polls and timers; whatever arrives afterwards checks whether it
   still applies. A change of account is cleaned up by reloading the page.

Example, the monitor of the administration (`views/admin/admin.js`, shortened):

```js
const adminState = viewState(() => ({ jobPollTimer: null }));     // 2. own state

function nextJobPoll(ms) {
  const timer = setTimeout(() => ifVisible(() => adminState.jobPollTimer === timer && pollJobStatus()), ms);
  adminState.jobPollTimer = timer;                                 // 4. only the last timer counts
}
function stopJobPolling() {
  if (adminState.jobPollTimer) clearTimeout(adminState.jobPollTimer);
  adminState.jobPollTimer = null;
}

registerActions({ triggerCsvSync, queueCatalogImages /* … */ });  // 1. + 3. handlers
registerView('monitor', {
  open: () => { stopJobPolling(); pollJobStatus(); },              // 2. load
  leave: stopJobPolling,                                           // 4. tear down
});
```

The navigation (`views/shell/navigation.js`) calls `runView(tab, 'open')` when a tab opens
and `runView('monitor', 'leave')` when switching away from the monitor (`core/view-hooks.js`); if the
part is not loaded yet, `on-demand.js` loads it and registers the hooks afterwards. A view with
timers or open streams needs `leave` and a call there.
