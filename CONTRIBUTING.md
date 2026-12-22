# Contributing to BrickInventory

*[Deutsch](CONTRIBUTING.de.md) · English*

Contributions are welcome: bug reports, suggestions for improvement, translations and code.
Issues and pull requests may be written in English or German.

## License and origin of contributions (DCO)

BrickInventory is licensed under the **GNU Affero General Public License 3.0 or later**
(`AGPL-3.0-or-later`, see [`LICENSE`](LICENSE)). Every contribution is licensed under the same
license.

Every commit carries a certificate of origin according to the
[Developer Certificate of Origin 1.1](https://developercertificate.org/): with the line

```
Signed-off-by: First Last <address@example.org>
```

you confirm that you may submit the contribution under the project license — because you
wrote it yourself or because it is already under a compatible license. Git
adds the line with `git commit -s`. The full text:

> Developer Certificate of Origin
> Version 1.1
>
> Copyright (C) 2004, 2006 The Linux Foundation and its contributors.
>
> Everyone is permitted to copy and distribute verbatim copies of this
> license document, but changing it is not allowed.
>
> Developer's Certificate of Origin 1.1
>
> By making a contribution to this project, I certify that:
>
> (a) The contribution was created in whole or in part by me and I
>     have the right to submit it under the open source license
>     indicated in the file; or
>
> (b) The contribution is based upon previous work that, to the best
>     of my knowledge, is covered under an appropriate open source
>     license and I have the right under that license to submit that
>     work with modifications, whether created in whole or in part
>     by me, under the same open source license (unless I am
>     permitted to submit under a different license), as indicated
>     in the file; or
>
> (c) The contribution was provided directly to me by some other
>     person who certified (a), (b) or (c) and I have not modified
>     it.
>
> (d) I understand and agree that this project and the contribution
>     are public and that a record of the contribution (including all
>     personal information I submit with it, including my sign-off) is
>     maintained indefinitely and may be redistributed consistent with
>     this project or the open source license(s) involved.

Code generated with AI tools is allowed; with the sign-off you confirm that you have
reviewed it and may submit it.

## Security vulnerabilities

Please do **not** report them as a public issue; follow [`SECURITY.md`](SECURITY.md)
instead.

## Running and checking locally

See the section “Development” in the [`README.md`](README.md), in detail in
[`Web-App/README.md`](Web-App/README.md) and [`Android-App/README.md`](Android-App/README.md).
To try it out with sample data, in `Web-App/`
`DEMO_DATABASE_URL=postgres://… npm run demo` is enough (accounts and passwords are printed on the
console afterwards; section “Demo with sample data” in [`Web-App/README.md`](Web-App/README.md#demo-mit-beispieldaten)).
An overview for reviewers is in [`docs/REVIEW-GUIDE.md`](docs/REVIEW-GUIDE.md).

Before a pull request, run the same checks as the CI:

- **Web app** (in `Web-App/`): `npm run lint`, `npm run format:check`, `npm run deps`,
  `npm run typecheck`, `npm run typecheck:frontend`, `npm run typecheck:tests` and `npm test`
  with a test database (`TEST_DATABASE_URL`, `REQUIRE_DB=1`).
- **Android app** (in `Android-App/`): `./gradlew testDebugUnitTest detekt :app:lintRelease
  moduleEdgesCheck koverVerifyApp`.

## Rules for code

The binding working rules are in [`CLAUDE.md`](CLAUDE.md) (in German); in short:

- **Language:** identifiers, comments, test names, file and schema names in English;
  commit messages and user-facing texts in German (Swiss spelling, «»). User-facing texts
  exist in German, English, French and Italian.
- **Comments** say in two to five lines *why* the code is the way it is; the history
  of a change belongs in the commit message.
- **Tests** check behaviour, not source text, and name their **counter-check** in the header: what
  was broken on purpose and which test then turned red.
- **Structure** is checked by tools (Biome with `Web-App/biome/*.grit`, dependency-cruiser,
  detekt, Lint, `moduleEdgesCheck`); a new rule belongs there.
- Security-relevant decisions and residual risks are in
  [`docs/SECURITY-DESIGN.md`](docs/SECURITY-DESIGN.md); a change to them belongs in the same
  pull request.
