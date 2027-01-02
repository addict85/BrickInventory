# Changes of the Android app

*[Deutsch](CHANGELOG.de.md) · English*

What users notice in each version of the app, newest first; versions up to 2026.12.27.1 have no section. The version is
the date of its tag `android-v…` ([`docs/ANDROID-RELEASE.md`](../docs/ANDROID-RELEASE.md)). The web app has its own list:
[`Web-App/CHANGELOG.md`](../Web-App/CHANGELOG.md).

## [Unreleased]

## [2027.1.2.1] - 2027-01-02

Update the server first: some points below need version 2.8.0.

### Added

- While a set is being created you can continue in the background; the old *Cancel* there cancelled nothing.
- While the server's address is being checked the field is locked, and the check can be cancelled.
- With a server from version 2.8.0 on, a renewed certificate no longer has to be confirmed on every device, if the
  server can prove it.

### Changed

- Gallery and minifigures ask the server every time they are opened, so what was added on the web or another device
  appears at once.
- The finance lists load in pages, which keeps them complete with large collections.
- Signing out and removing a received share no longer wait for the other server.
- A server that does not answer no longer keeps the app waiting without end.
- Long words are hyphenated at a large font size, and the wishlist's buttons move below the search.
- French and Italian address you informally everywhere and name the web app's menu as it is called there.

### Fixed

- One piece fewer or more changes only the quantity. Until now the price and condition shown could replace those of
  another purchase.
- Changes made offline are no longer lost when a proxy answers in place of the server.
- A refused entry or a failed scan comes back into its form, with what you typed and the reason.
- A revoked share disappears from the list of your shares.
- The field for a price alert is empty after the account's currency has changed; until now the old amount could be
  saved in the new currency.
- The chosen owner stays when you turn the device.

### Security

- The widget hides its amounts as soon as the app's PIN is due, also on a device without a screen lock.
- The app's settings no longer go into a backup of the device or to a new device.
- A sign-out the system interrupts is finished at the next start, so no data of the account stays behind.

## [2027.1.1.1] - 2027-01-01

### Fixed

- Opening a voucher's PDF, number or PIN, the administration and the second-factor settings work again after confirming
  with fingerprint or screen lock. The released app could not send the confirmation at all and reported that the server
  had not been reached.
- Leaving someone else's share, and retrying or cancelling a job on the *Jobs* page, reach the server again. They had
  the same fault.

## [2026.12.31.1] - 2026-12-31

### Changed

- After a switch between BrickLink and Brick Owl, finances and the detail pages also name the service the older prices in
  the history come from, with a link, with a server from version 2.5.2 on.

### Fixed

- After confirming with fingerprint or screen lock (for example to open a voucher's PDF) the app repeats a request that
  got lost on the way instead of giving up, and no longer says the server refused when it was not reached.

## [2026.12.30.1] - 2026-12-30

### Added

- The *Jobs* page shows Brick Owl's calls of the day and the job that loads Brick Owl's IDs, and lets administrators
  change the daily limit, with a server that counts the calls.

### Changed

- The page *Background jobs* is now called *Jobs*.

## [2026.12.29.2] - 2026-12-29

### Added

- With a server from version 2.4.0 on, market prices can also come from Brick Owl; the server's administrator chooses
  the service in the web app. Finances and the detail pages name the service the prices come from, with a link.

### Changed

- Settings → Privacy shows the notice BrickLink prescribes for users of its API, and an address for questions.
- The start-up profile, which speeds up the first starts after an update, is renewed.

## [2026.12.29.1] - 2026-12-29

A server from version 2.3.0 on asks every app to sign its requests. If the app wants a new sign-in after the server's
update, sign in once more; changes not yet sent stay on the device.

### Added

- The app tells apart why a server does not bind a device: if it cannot be bound at all, the app says so at the sign-in
  and on the devices page and names what the server's operator can do, instead of asking you to sign in again and again.
- A server can also bind devices without key attestation, for example with a custom Android, if its operator allows it;
  the devices list marks them.

### Changed

- Thumbnails already on the phone appear at once, even if your server is slow or out of reach; newer images are fetched
  in the background.
- A set's detail leads to its parts and minifigures right at the top.
- A tap on the widget opens the finances.
- Setup shows only one highlighted button at a time, and the other one is easy to see. The field for the one-time code
  has a shorter name, and the catalog search has room at a large font size.
- The privacy policy says exactly what stays on the device after signing out, what is kept of a voucher, and that opening
  a share contacts the server in its link. In the version without Google services it names only what that version contains.
- The version without Google services says in the settings that it does not announce updates.

### Fixed

- A filter on an account or storage location without sets no longer leaves an empty gallery with no way out: the filter
  stays visible and can be removed.
- Letters no longer disappear while you type quickly into a search field.
- Scanning a barcode no longer ends without a result when checking your own collection fails.
- The scanner no longer keeps reading camera images behind the dialog of a hit, which saves battery.
- A price alert shows the currency it was saved in, even after you change your currency.
- Without BrickLink access the price alerts page says that no alert can go off, and offers no new one.
- On a server that does not ask LEGO for balances, the vouchers page no longer offers a balance check.
- Searching in a shared collection sends fewer requests, and a server that reports wrong totals no longer keeps the app
  loading.

### Security

- An edit that is being sent while you switch accounts can no longer go out under the other account.
- Signing out at an unlucky moment no longer ends the next sign-in right away; the count of wrong app PIN tries survives
  the app being killed.

[Unreleased]: https://github.com/addict85/BrickInventory/compare/android-v2027.1.1.1...HEAD
[2027.1.2.1]: https://github.com/addict85/BrickInventory/compare/android-v2027.1.1.1...android-v2027.1.2.1
[2027.1.1.1]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.31.1...android-v2027.1.1.1
[2026.12.31.1]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.30.1...android-v2026.12.31.1
[2026.12.30.1]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.29.2...android-v2026.12.30.1
[2026.12.29.2]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.29.1...android-v2026.12.29.2
[2026.12.29.1]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.27.1...android-v2026.12.29.1
