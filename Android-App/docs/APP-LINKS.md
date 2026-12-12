# App links and launcher shortcuts

The server runs on a host the app only learns at sign-in, so verified https App Links
(`assetlinks.json`, `autoVerify`) are impossible. The app therefore accepts its own scheme
`brickinventory://`, received only by `LinkEntryPoint` (exported, no UI). It checks the link
with `AppLink.parse` (core-state), stores the target in the `LinkInbox` and starts
`MainActivity` without any data. The NavHost turns the target into navigation in one
place: `app/link/OpenLink.kt`.

## Accepted forms

| Link                               | Opens                                          |
|------------------------------------|------------------------------------------------|
| `brickinventory://set/{setNumber}` | set detail, e.g. `brickinventory://set/75192-1` |
| `brickinventory://scan`            | barcode scanner (as the gallery's scan button)  |
| `brickinventory://add`             | the gallery's "Add set" form                   |
| `brickinventory://wanted`          | wishlist                                       |

- Scheme and host are case-insensitive; a trailing `/` is allowed.
- A set number is 1–20 characters of `0-9 A-Z a-z -`.
- Anything else (query, fragment, port, user, extra path segments, other hosts) is not a
  target: the app starts on its normal start screen.
- Links only navigate; none adds, changes or deletes data, since any app may send one.
- Without a sign-in the target waits and opens after the sign-in (`AppLink.needsSignIn`).

## From a web page

A browser only hands over the link when the page names the package, so no other app can
claim it, and falls back to the web page when the app is missing:

```
intent://set/75192-1#Intent;scheme=brickinventory;package=ch.brickinventoryapp;S.browser_fallback_url=https%3A%2F%2Fserver.example%2F%23%2Fset%2F75192-1;end
```

The debug build has the package `ch.brickinventoryapp.debug`.

## Launcher shortcuts

`app/src/main/res/xml/shortcuts.xml`: Scan, Add set, Wishlist. Each opens the matching
link above through `LinkEntryPoint`, so shortcuts and links share the same path.

## Adding a target

1. A new `AppLink` subtype and its form in `AppLink.parse` (core-state, `AppLinkTest`).
2. The host in the `LinkEntryPoint` intent filter (`AndroidManifest.xml`).
3. Its destination in `OpenLink.kt` (the `when` does not compile without it) and a case in
   `AppLinkNavigationTest`.
4. A target that must open without a sign-in overrides `needsSignIn`.
