# View-only shares

*[Deutsch](sharing.de.md) · English*

An account invites a person without an account by email. They see selected areas of the owner's
collection and can change nothing. Code: `src/shares/`, migration `0156-shares.sql`, contract
`src/contract/shares.ts`, guest page `views/share.html` with `public/js/share-main.js` and
`public/js/guest-app.js`, owner page
`public/js/views/shares/shares.js` (Menu → Shares). Threat model: `docs/SECURITY-DESIGN.md` (section
“View-only shares”).

## Flow

1. The account creates a share: email, name of the person, displayed own name, areas
   (`sets`, `parts`, `minifigs`, `wanted`, `finances`), “Show purchase prices” (default on; only with
   `finances`, otherwise off whatever the client sends — `pricesShown()` in `src/shares/rules.ts`, and
   `row_security_share_prices()` in the database),
   validity (default 90 days, at most 365). Vouchers do not exist as an area.
   Without a mail server and `APP_BASE_URL` (`mailReady`) creating is blocked (503
   `share_mail_not_ready`): the code reaches the guest only by mail. A share is a
   lasting access: creating and extending require the step-up proof (password, with a second
   factor its code or a passkey; web `withStepUp()`, app `StepUpGate`), and the owner
   receives a notice mail with “That was not me – lock account”. Both names appear in the
   invitation mail and follow the rule of device names (no addresses, domains, quotation marks).
2. The server mails the link. It stores only the SHA-256 of the token; “Send again” therefore
   creates a new token, and the old link is then no longer valid. As with revocation, the
   guest sessions and an open code end too: confirmed devices open the new link once more.
3. The guest opens the link. The page reads the token from the fragment, removes it from the
   address bar and sends it by POST. `GET /share` consumes nothing (mail scanners).
4. `POST /api/v2/share/open` mails an eight-digit code (15 minutes, five attempts) to the
   invited address. The answer is always `{ sent: true }`; only a known token of a
   revoked or expired share gets 410.
5. `POST /api/v2/share/confirm` with token and code opens a guest session: in the browser a cookie
   `__Host-bim.share` (httpOnly, SameSite=Strict, Secure; without TLS `bim.share`), in the app a
   `guest_token`. The cookie carries the guest secret encrypted with AES-256-GCM (data key,
   `encryptCookie()` in `src/infra/secret.ts`); a modified or unencrypted value counts
   as no session (401 `share_session_invalid`).
6. The read routes under `/api/v2/share/…` run under the database's share proof
   (`prove_share()`): only `SELECT`, only the rows of the shared areas, never vouchers.

Revocation deletes guest sessions and an open code; an expired or revoked link and every
guest session answer immediately with 401/410. Extending applies from today and wakes confirmed devices
up again. A guest session ends after 30 days without use, an app session without a
device key (older app) after 7 days. Lock link, password change,
“Forgot password”, deactivation and every other ending of all of the account's access revoke
all its shares; a deactivated owner account ends the share for the guest check too
(410 `share_revoked`). A revoked share leaves the owner's list at once; its row stays 90 days so that
a guest who still opens the link reads that it was revoked.

## API

Owner (signed in, session or token):

| Route | Effect |
|---|---|
| `GET /api/v2/shares` | `{ mail_ready, shares: Share[] }`; per share the status (`active`/`expired`), last opened, devices, recent accesses (`code_sent`/`confirmed`/`opened`, `web`/`app`): the ten newest sign-in events and next to them the ten newest openings |
| `POST /api/v2/shares` | `{ email, invitee_name, owner_name?, views[], show_purchase_prices?, valid_days?, language?, password?, code?, passkey? }` → `{ share }`, mails the link; step-up (400 `current_password_required`/`second_factor_required` with `step_up`), names otherwise 400 `share_name_invalid`/`share_owner_name_invalid` |
| `POST /api/v2/shares/:id/extend` | `{ valid_days?, password?, code?, passkey? }` (default 90) → `{ share }`; step-up as above |
| `POST /api/v2/shares/:id/revoke` | → `{ share }` |
| `POST /api/v2/shares/:id/resend` | new token, new mail → `{ share }`; at most 3 per share and day |

Invitation mails (creating and “Send again” together) are limited per account to 10 per hour and 30 per day
(429 `too_many_requests`).

Guest (without an account; open at the entrance, in the contract `access` 'public' or 'guest'):

| Route | Effect |
|---|---|
| `POST /api/v2/share/open` | `{ token, client? }` → `{ sent: true }`; throttled per address (20/h) and per share (5/h) |
| `POST /api/v2/share/confirm` | `{ token, code, client?, request_key? }` → `{ share, guest_token? }`; `guest_token` only with `client: "app"`, otherwise a cookie; `request_key` only from the app (P-256, SPKI, Base64), binds the session to the device; throttled per address (30/h) |
| `POST /api/v2/share/logout` | ends the guest session of this device |
| `GET /api/v2/share/info` | `{ share: { owner_name, views, show_purchase_prices, expires_at, currency } }`, counts as “opened”, at most once per guest session and hour |
| `GET /api/v2/share/sets` · `parts` · `minifigs` · `wanted` | own projections, `search`, `page`, `page_size`; the filters and sort orders of the owner page (sets: `theme`, `sort`, by price and purchase date only with purchase prices; parts: `color`, `category`, `spare`, `order`, `exclude_manual`, `with_sets`; figures: `source`; wanted list: `condition`, `sort`); an area that is not shared is 403 `share_view_not_allowed` |
| `GET /api/v2/share/stats` | the counters above the collection; parts and figures only if the share shows them, otherwise 0 |
| `GET /api/v2/share/parts/stats` · `colors` · `categories` · `manual` | counters, colour and category filters, individually recorded parts (purchase prices only with “Show purchase prices”) |
| `GET /api/v2/share/minifigs/stats` · `manual` | the same for figures |
| `GET /api/v2/share/sets/:setNumber` · `…/price-history` | a set with its instructions in the owner's order (`instructions[]`: `id`, `description`, `url`, `has_file`, `manual`), `pnl_amount` (market price minus average purchase price like `/sets/:setNumber/price`, only with “Show purchase prices”), its price history; a set that the share does not show is 404 |
| `GET /api/v2/share/sets/:setNumber/acquisitions` | the purchases of the set: day, condition, quantity, price, currency, estimated; empty without “Show purchase prices” |
| `GET /api/v2/share/sets/:setNumber/instructions/:id` | the PDF of a catalogue instruction with `has_file` (attachment, range requests; only the first request counts against the guest budget) |
| `GET /api/v2/share/sets/:setNumber/uploads/:id` | the file of an own instruction of the owner (`manual`, `has_file`) for this set, otherwise 404; as above |
| `GET /api/v2/share/wanted/:setNumber` | the entries of a wanted set, its price history and a catalogue block (`theme_name`, `num_parts`, `minifigs`, `bricklink_url`, `price_comparison_url`) from the server's tables |
| `GET /api/v2/share/finances` | market value, history, sets with market price (for the app); purchase prices, cost basis and profit only with “Show purchase prices”, otherwise `null` |
| `GET /api/v2/share/finances/sets` · `parts` · `minifigs` | the valuation like the owner's `/finance/valuation`, without `page_size` all rows; `search`, `sort` (`name`, `value`, with purchase prices also `purchase`, `pnl`); purchases, purchase prices and profit only with “Show purchase prices” |
| `GET /api/v2/share/finances/overview` | cards and value curve like `/finance/overview` (`period`); whatever only purchase prices yield is `null` or 0 |

The responses have the shape of the owner routes (the same field names), every field named individually;
the app's older fields stay. Only the value curve (`/finances/overview`, `/finances`) counts as an
expensive request against the smaller budget.

The app sends the guest session as `Authorization: Share <guest_token>`. When confirming it creates
a separate key per share (EC P-256 in the keystore, without attestation) and sends the
public part as `request_key`; every further request of this session then carries
`X-Request-Proof` like a bound app token (migration 0163, `src/shares/guest.ts`). A `guest_token`
copied from the device thus opens nothing. Sessions of older apps without a key remain valid,
but end after 7 days without use, and the owner sees them as `unbound_devices`; from
`REQUEST_PROOF_REQUIRED_FROM` they end, and an app confirmation without a key is rejected.
Images (`/images/…`, `/api/v2/img-proxy`) take the cookie and header likewise. Via the image proxy
a guest only fetches addresses that a response of their share has named (otherwise 403): the server
remembers the image addresses of every guest response before sending (`share_image_grants`, migration 0160);
nothing changes on the client. The budget counts per share.

## Guest page

The guest page is the owner's page: `views/share.html` is assembled like `index.html` from the
templates under `views/` (`scripts/build-frontend.js`), with the header of the share (language,
“End on this device”, validity, “Open in the app”), code step and end. After the code
`share-main.js` loads the part `guest-app.js`; it starts the owner's views, dialogs and router
(`guestShown` instead of `appShown`, so that nothing of the account starts). Tiles,
tables, filters, sorting, loading more at the end of the list, the detail dialogs and the addresses
(`#/sammlung`, `#/teile` …) stay the same.

- `<html data-guest>` (`core/share-mode.js`): the modules of the owner page then draw read-only,
  for example the quantity as “×2”, purchases without “Edit purchase prices”, no storage location, no price alert,
  a recorded part in the dialog of a set part.
- Every read request goes via the table in `generic/guest-api.js` to its guest route; whatever is missing
  there and every write is answered by `generic/api-raw.js` on the page with 403, without a request.
  401 and 410 show the end of the share.
- `generic/read-only.js` hides whatever writes (the same rule as locking without a network,
  `writes()` in `generic/connection.js`), plus every area `data-owner-only` in the templates
  (recording, import, account choice, dialog footers, catalogue and “More”).
- `data-share-view` on the bar, collection switch and counters hides what the share does not
  show; `data-share-prices` (profit card, purchase prices and price range, sorting by price) without
  “Show purchase prices”. An address of an area not shown opens the first shown one.

A guest with “Sets” sees in the set dialog the same instructions as the owner: the catalogue data
(`shared_instructions`, the same per set for all accounts) and after that the owner's own ones
(table `instructions`, `manual: true`; uploads under `data/uploads/`, where only own instructions
lie, remembered links only with `url`). The numbers of both tables can be equal, therefore each has its own file route. The PDF
opens in the app's viewer: on the web via the guest route (cookie), in the app via the same route
with the guest session, only in memory (memfd, at most 64 MB) like a voucher PDF, so that nothing
of a share stays on the device. A guest never sees vouchers. Error codes: `share_revoked`,
`share_expired` (410), `share_session_invalid` (401), `share_code_invalid` (400),
`share_view_not_allowed` (403), `too_many_requests` (429).

## Link and hand-over to the app

Link in the invitation:

```
https://<APP_BASE_URL host>/share#t=<token>[&fp=<fingerprint>]
```

- `t`: 32 random bytes, base64url (43 characters).
- `fp`: only with an internal CA (`CA_CERTIFICATE`) and an `https` base, like `fp` in the QR code of
  pairing: Base64 of the SHA-256 over the public key (SPKI) of the root,
  percent-encoded (`encodeURIComponent`). With a public certificate `fp` is missing, and the app then trusts
  the system. The rules of QR pairing (AS-2) apply to the app: no pin without confirmation;
  if the chain is publicly valid, `fp` must match it.

On Android the guest page offers “Open in the app” before the code step, with exactly this
reference (package of the release app `ch.brickinventoryapp`):

```
intent://share/<host[:port]>?h=<handoff>[&fp=<fp>]#Intent;scheme=brickinventory;package=ch.brickinventoryapp;S.browser_fallback_url=<encodeURIComponent(https://<host[:port]>/share#t=<token>[&fp=<fp>]&web=1)>;end
```

The page fetches `<handoff>` right before with `POST /api/v2/share/handoff`: the token, sealed with the
data key (`encryptCookie`, purpose `share-handoff`), valid for two minutes. The app exchanges
it with `POST /api/v2/share/handoff/redeem` for the token, exactly once (`src/shares/handoff.ts`).
Another app that also registers the scheme would thus only get a used or expired
reference. In addition the share belongs to the first app device that confirms its code
(`shares.bound_request_key`, migration 0193): another device and the browser afterwards get
`share_bound_elsewhere` (403) until the owner sends a new link (“Send again” resets the
binding).

If the token came fresh from the fragment (link from the invitation), the page calls the same reference
once itself, without a tap (`location.replace`), only with `tried=1` instead of `web=1` in the
fallback address. This happens right at load, before `GET /share/info`, and also with an existing
guest session: a phone that has already confirmed the link in the browser should still open the app.
With a known token the web view also offers the button.

- Chrome (`ExternalNavigationHandler`, `RedirectHandler`) lets a navigation without a gesture go to an app only
  if the navigation chain came from another app (link in the mail app,
  also a Custom Tab) or began with a gesture, is at most 15 seconds old and contains no reload
  or back. Otherwise and without an installed app, Chrome loads the fallback address in the tab.
  Only Chromium's source code and the behaviour of the page in headless Chrome have been checked
  (`test/shares/share-handover-browser.test.js`), not on a device.
- The page with `tried=1` never tries again and shows the button; the fallback address
  differs only in the fragment, and `hashchange` reloads the page. Without a fallback address
  Chrome would send to the Play Store if the app is missing.
- No attempt after a reload, tab restoration or return from the app (the fragment is
  gone then), with `web=1`, on iPhone and desktop.

- Android builds an `ACTION_VIEW` from it with the data
  `brickinventory://share/<host[:port]>?h=<handoff>[&fp=<fp>]` and the fixed package; only the genuine
  app can receive it. It is taken by the app's existing link filter (`LinkEntryPoint`, host
  `share`); there is no https filter, as it would have to accept every host.
- The app link carries no token, only the one-time reference (`h`); older pages with `t=` still
  open. Mail link and fallback address keep the fragment. The reference has exactly one `#`;
  `Intent.parseUri` looks for the extras from the last one, so the fallback address is
  completely percent-encoded.
- If the app is not installed, Chrome opens `S.browser_fallback_url`; after the button
  `web=1` tells the page not to offer the app again. The guest stays in the web view.
- In the app (`feature-share`, see `Android-App/docs/APP-LINKS.md`): `AppLink.Share` checks
  host (only a name or IP, optional port, no userinfo) and token form; the server is always
  `https://<host[:port]>`. Then `POST /api/v2/share/open` with `client: "app"`, code entry,
  `POST /api/v2/share/confirm` with `client: "app"`; store the `guest_token` encrypted,
  separately from the sign-in token, keep data only in memory. With `fp` the app pins the root
  (rules of QR pairing), without `fp` the system trust applies. 410 shows a hint and
  offers “Remove” (which calls `POST /api/v2/share/logout` and deletes the access), 401 asks
  for the link from the invitation again, 403 hides the area. Several shares, also from
  different servers, are listed in the app under “Shared with me”.
- The view of a share in the app is, as on the web, that of the owner: the same bar (only with the
  shared areas), the same switch sets | parts | figures, the same tiles, filters,
  sort orders, counters and detail pages from `core-ui` (package `uiinventory`), without recording, changing and deleting.
  Images are loaded by a separate image loader only via the guest session into memory, without a disk cache.

A debug app (`ch.brickinventoryapp.debug`) does not receive the hand-over; it opens links by hand.
