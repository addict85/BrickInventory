# Contributing to BrickInventory

*[Deutsch](CONTRIBUTING.de.md) · English*

Contributions are welcome: bug reports, suggestions for improvement, translations and code.
Issues and pull requests may be written in English or German.

## License and origin of contributions (DCO)

BrickInventory is licensed under the **GNU Affero General Public License 3.0 or later**
(`AGPL-3.0-or-later`, see [`LICENSE`](LICENSE)). Every contribution is licensed under the same
license.

Every commit from outside carries a certificate of origin according to the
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

The check `Sign-off (DCO)` looks for this line on every commit of a pull request **from a fork**. It
checks only that the line is there and carries the author's address; it cannot check whether the
statement is true. Branches of this repository itself are not checked: they come from the maintainer,
who answers for their content by merging them.

Code generated with AI tools is allowed. With the sign-off you confirm that you have read it and may
submit it. How this project itself uses AI: [`GOVERNANCE.md`](GOVERNANCE.md#ai-generated-code).

The Play version of the app links proprietary Google libraries. An additional permission for this
under section 7 of the AGPL is **proposed, not in force**:
[`docs/PROPOSAL-AGPL-SECTION-7.md`](docs/PROPOSAL-AGPL-SECTION-7.md).

## Security vulnerabilities

Please do **not** report them as a public issue; follow [`SECURITY.md`](SECURITY.md)
instead.

## Running and checking locally

See the section “Development” in the [`README.md`](README.md), in detail in
[`Web-App/README.md`](Web-App/README.md) and [`Android-App/README.md`](Android-App/README.md).
To try it out with sample data, in `Web-App/`
`DEMO_DATABASE_URL=postgres://… npm run demo` is enough (accounts and passwords are printed on the
console afterwards; section “Demo with sample data” in [`Web-App/README.md`](Web-App/README.md#demo-mit-beispieldaten)).

## Rules

All rules stand in one file: [`docs/CONTRIBUTING-RULES.md`](docs/CONTRIBUTING-RULES.md). For a first
pull request you need the change, a test that runs it, the checks for the app you touched
([commands](docs/CONTRIBUTING-RULES.md#before-you-push)) and `git commit -s`. Counter-check patches and
missing translations are added by a maintainer if you leave them out.

## More

[`docs/CONTRIBUTOR-QUICKSTART.md`](docs/CONTRIBUTOR-QUICKSTART.md) (first green test),
[`docs/CODEBASE-MAP.md`](docs/CODEBASE-MAP.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md),
[`GOVERNANCE.md`](GOVERNANCE.md), [`SUPPORT.md`](SUPPORT.md).
