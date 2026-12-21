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
| `brickinventory://share/{host[:port]}?h={handoff}[&fp={fp}]` (older pages, until 2027-03-01: `t={token}`) | a read-only share received as a guest (feature-share) |

- Scheme and host are case-insensitive; a trailing `/` is allowed.
- A set number is 1–20 characters of `0-9 A-Z a-z -`.
- Anything else (query, fragment, port, user, extra path segments, other hosts) is not a
  target: the app starts on its normal start screen.
- `share` is the one form with a query (`ShareLink.kt`): `{host}` is a plain name, an IPv4 (no
  leading zeros) or a bracketed IPv6 literal with an optional port 1–65535 — no user info, path
  or fragment; `h` is the guest page's sealed handoff (40–400 base64url characters), `t` the 43-character base64url
  token of older pages, `fp` (optional, percent-encoded) the SHA-256 of the root's public key in Base64. Only `h`, `t`
  and `fp`, each once, and exactly one of `h` and `t`. `t` opens only until `LEGACY_TOKEN_LINKS_UNTIL` (2027-03-01,
  UTC, `ShareLink.kt`): a link passes through other apps and the clipboard, and the plaintext token in it opens the
  share; afterwards the link opens nothing. Once the day has passed, the task `legacyShareLinksGate` stops a release
  build until the `t` branch is removed. The app always speaks https to `{host}`; `fp` is only a hint, never a
  trust anchor by itself;
  without `fp` the system CAs decide. With `fp` the chain must carry that root (`trustJob`),
  but anyone can make a link, so the root counts only under the QR sign-in's rule
  (`foreignPinCounts`): at once if it is a system root or the root of a share already stored
  for the host, otherwise only after its last 32 hex characters are typed in from a second
  source (the owner's web app or the browser's certificate details). Until then the code step
  shows the typing field and sends nothing (`ShareRepository.pinPending`).
- A host on this device or a private network (`localhost`, loopback, link-local, RFC 1918,
  IPv6 ULA; literals only, names are not resolved, `isLocalAddress`) opens only with `fp`, and
  there even a system root must be typed in: no public CA certifies such an address. The code
  step names the server on its own line and warns for such a host.
- A link may arrive over a running account session and chooses its server freely. Unless
  `{host}` is the signed-in account's own server, the host of a share already stored, or one
  the guest confirmed before, the code step first shows it as a **foreign server** («Fremder
  Server», the host in large type, the local-address warning where it applies) and sends
  nothing until „Diesem Server vertrauen“ (`RedeemViewModel.trustHost`, `ForeignHostTest`).
  The yes is remembered per host under the guest vault (`GuestShareStore.trustHost`,
  `ForeignHostsTest`); „Abbrechen“ leaves without a request.
- The handoff (or the older token) sits in the query because a `brickinventory://` link reaches no server; the web
  app's mail link and fallback keep the token in the fragment.
- Links only navigate; none adds, changes or deletes data, since any app may send one.
- Without a sign-in the target waits and opens after the sign-in (`AppLink.needsSignIn`).
  `share` is the exception: a guest has neither account nor server, so it opens at once,
  setup included. Opening it sends nothing; the code is mailed only on „Code senden“.
  The token never enters the navigation route (saved with the back stack): `ShareLinks` holds
  the link in memory and the route carries a random id. After the process died the code step
  asks to open the link again.

## From a web page

A browser only hands over the link when the page names the package, so no other app can
claim it, and falls back to the web page when the app is missing:

```
intent://set/75192-1#Intent;scheme=brickinventory;package=ch.brickinventoryapp;S.browser_fallback_url=https%3A%2F%2Fserver.example%2F%23%2Fset%2F75192-1;end
```

The guest page of a share does the same (`Web-App/docs/sharing.md`), but never with the token in the app link:
another app may register the scheme too. `h` is a handoff the server seals for two minutes and takes back once
(`POST /api/v2/share/handoff/redeem`); the share itself belongs to the first device that confirms its code.

```
intent://share/server.example?h=<handoff>#Intent;scheme=brickinventory;package=ch.brickinventoryapp;S.browser_fallback_url=https%3A%2F%2Fserver.example%2Fshare%23t%3D<token>%26web%3D1;end
```

Opened from the invitation, the guest page calls this link once by itself, with `tried=1` instead of
`web=1` in the fallback, also when the browser already holds a guest session; Chrome lets it through only when the page was opened from another app (a mail
app) or by a tap, so otherwise the button stays. Details and the loop guard: `Web-App/docs/sharing.md`.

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
