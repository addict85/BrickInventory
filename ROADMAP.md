# Roadmap

A rough plan, derived only from what the project has already announced in
[`Web-App/CHANGELOG.md`](Web-App/CHANGELOG.md), [`Web-App/compat.json`](Web-App/compat.json),
[`Web-App/docs/ops/UPGRADE.md`](Web-App/docs/ops/UPGRADE.md) and [`docs/`](docs/). Dates are the
ones those files commit to; nothing here is a promise beyond them. Ideas and requests: open an
issue (feature request template).

## Now: the next release (1.x)

Listed under "Nächste Fassung" in the changelog and partly merged on `main`:

- **Security:** sessions and second factor reachable from the web process only through database
  functions, row security with `FORCE`, separate start bans (`DB_ALLOW_*`), signed app requests,
  browser-minted tokens limited to 30 days, `REQUIRE_SECOND_FACTOR=all` as default, per-IP rate
  limit in front of the sign-in paths, ZAP scan with sign-in.
- **UI:** simpler user menu, "More → Account" groups household, shares and the Android app;
  clearer empty states; undo instead of confirmation for restorable deletions in the app.
- **Server:** bounded data export, upload quota from stored file sizes, start password outside
  `data/`, Brickset key via POST.

## Dated transitions already announced

| Date | What happens | Source |
| --- | --- | --- |
| January 2027 | Yearly cut-off of old migrations (`MINIMUM_VERSION`, new `db/base.sql`) | `Web-App/docs/ops/MIGRATIONS.md` |
| 2027-02-01 | Every app access must sign its requests (`REQUEST_PROOF_REQUIRED_FROM`); unsigned older apps must pair again | `docs/REVIEW-GUIDE.md`, `.env.example` |
| 2027-03-01 | Guest links with a plain token (`t=`) of older app versions stop opening; mass deletion from the app needs the step-up (`APP_DELETION_STEP_UP_FROM`) | `docs/REVIEW-GUIDE.md`, `src/infra/config.ts` |
| 2027-06-30 | Fallback for the old start password location `data/` ends | `compat.json` (`start-password-in-data`) |
| 2027-12-31 | Sunset of most compatibility paths in `compat.json` (v1 secrets, bcrypt hashes, old contract fields, old script paths …) | `compat.json` |
| 2028-01-01 | German environment variable names and other German fallback names stop working | `UPGRADE.md#ausweichnamen`, `compat.json` |

## Next major: 3.0.0 with API version 3

- 2.0.0 (24 Dec 2026) carries the breaking steps of `UPGRADE.md` but keeps every fallback.
- 3.0.0 removes every entry of `compat.json` (`removeAfter: 3.0.0`), including the German variable
  names; ships no earlier than 2028-01-01 because of that promise.
- API version 3 drops the duplicate money fields and the legacy routes kept for released apps
  (`GET /api/v2/catalog/bricklink`, German trash kinds for apps below `X-App-Api` 3).

## Open points and accepted residual risks

These are known and documented; changing them is welcome but needs a design discussion first
(issue, then ADR or an update of `docs/SECURITY-DESIGN.md`):

- A stolen session can read and change the collection while it lives; permanent changes need the
  step-up.
- With `REQUIRE_SECOND_FACTOR=admins` the step-up of a user without a second factor is the password.
- Admins can reset any account: visible (announcement, mails, log) but not preventable.
- The data key lives on the same machine: it protects backups, not a compromised host.
- Code running in the web process can act account by account through the `sys_*` functions, but
  cannot list all hashes.
- The first pairing of the own CA in a browser relies on comparing the fingerprint by hand.
- The Android app does not check revocation under a private certificate pin; without the strict
  lock the app lock only covers the UI.
- Instructions from brickinstructions.com (scans of LEGO's instructions) are fetched as a fallback
  and are not covered by `LEGO_COM_REQUESTS`; whether to keep them, or put them behind a switch of
  their own, is open ([THIRD-PARTY-DATA.md](docs/THIRD-PARTY-DATA.md)).
- Of nine sketched designs, Werkbank, Farbfächer, Noppe and Hochglanz are built; whether Papier, Kontrast,
  Vitrine, Blaupause or Mosaik follows is open. The sketches are in git: `git show f978e749:.design-mockups/README.md`.
- Full list with compensating controls: [`docs/SECURITY-DESIGN.md` → Known residual risks](docs/SECURITY-DESIGN.md#bekannte-restrisiken)
  and [`Android-App/INVARIANTS.md` → Carried on purpose](Android-App/INVARIANTS.md#bewusst-getragen).

## Open-source housekeeping

- A second maintainer (see [GOVERNANCE.md](GOVERNANCE.md)), "good first issue" labels and the
  OpenSSF Best Practices badge: [`docs/OPEN-SOURCE-TODO.md`](docs/OPEN-SOURCE-TODO.md).

## Out of scope

- A hosted service run by the project: BrickInventory is self-hosted.
- 32-bit ARM (`armv7`) images: no `sharp` build for musl on armv7 (README, Raspberry Pi section).
- Distribution of the Android app outside Google Play (no signed APKs; `docs/ANDROID-RELEASE.md`).
