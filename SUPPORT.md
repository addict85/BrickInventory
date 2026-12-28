# Support

## Where to get help

| Need | Where |
| --- | --- |
| Installation, operation, update | [README.md](README.md), [`Web-App/README.md`](Web-App/README.md), [`Web-App/docs/ops/UPGRADE.md`](Web-App/docs/ops/UPGRADE.md), system requirements in [`Web-App/docs/ops/REQUIREMENTS.md`](Web-App/docs/ops/REQUIREMENTS.md) |
| A bug | [GitHub issue](https://github.com/addict85/BrickInventory/issues/new/choose), template "Bug report" |
| An idea or request | GitHub issue, template "Feature request"; check [ROADMAP.md](ROADMAP.md) first |
| A security problem | **never public**: Private Vulnerability Reporting, see [SECURITY.md](SECURITY.md) |
| A Code of Conduct concern | see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md#enforcement) |
| Contributing | [CONTRIBUTING.md](CONTRIBUTING.md), [`docs/CONTRIBUTOR-QUICKSTART.md`](docs/CONTRIBUTOR-QUICKSTART.md) |

Issues and pull requests may be written in English or German. Support is given by volunteers on a
best-effort basis; there is no guaranteed response time except the security timeline in
SECURITY.md.

## Which versions receive fixes

The server follows [semantic versioning](https://semver.org/) since 1.0.0 (`version` in
`Web-App/package.json`; `GET /api/v2/health` names it to admins).

| Component | Bug fixes | Security fixes |
| --- | --- | --- |
| Server / Docker images | newest minor release (today `2.2.x`) | newest minor, and the one before (today `2.1.x`) for three months after the next minor is released |
| Android app | latest version on Google Play | latest version on Google Play |
| Older major releases | none | none, once the next major has been out for three months |

Fixes are released as a new patch version and a new signed image; there are no backports to
individual commits. Run the newest image of your minor line (`scripts/ops/check-image.sh`).

## Deprecation policy

What the project already does, written down as a rule:

- **Removal only in a major release.** Every fallback for an earlier version (old setting names,
  old values, old contract fields, routes kept for released apps, old data formats) is an entry in
  [`Web-App/compat.json`](Web-App/compat.json) with `removeAfter` (the major that drops it) and a
  `sunset` date. `npm run lint` fails once either is reached, so nothing outlives its announced end.
- **At least six months' notice** between marking something deprecated and removing it, and never
  before the `sunset` or `promisedUntil` date in `compat.json`.
- **Settings:** a renamed environment variable keeps its old name as a fallback (`RENAMED_VARIABLES`
  in the server, read from `compat.json`; `setting NEW OLD` in `scripts/ops`; `${NEW:-${OLD}}` in
  `compose.yaml`), and the server names every old name in use at start. The German names of the
  December 2026 rename work until **2028-01-01**. Settings that are no longer read are named at
  start instead of being silently ignored.
- **API for app clients:** routes and fields kept for released apps are marked `legacy` in the
  contract and answer with `Deprecation` (RFC 9745) and `Sunset` (RFC 8594) headers. Apps send
  their API level in `X-App-Api`; below the minimum (`API_MIN_APP`) the server asks for an update
  instead of misbehaving. Dated transitions for released apps (for example the end of guest links
  with a plain token on 2027-03-01) are announced in `.env.example` and can be moved by the operator.
- **Database:** migrations only go forward; a database older than the yearly cut-off is told which
  intermediate version to install first ([`MIGRATIONS.md`](Web-App/docs/ops/MIGRATIONS.md)).
- Every breaking step is listed in [`UPGRADE.md` → "Brechende Schritte je Fassung"](Web-App/docs/ops/UPGRADE.md#brechende-schritte-je-fassung).
