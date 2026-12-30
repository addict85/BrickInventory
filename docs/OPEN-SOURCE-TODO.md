# Open-source to-do for the maintainer

Steps only the repository owner can take: they need GitHub settings, an external account or a
legal judgement. State of 27 Dec 2026; tick them off in a pull request that edits this file.

## GitHub settings

- [ ] **Private Vulnerability Reporting** (Settings → Code security). It was off on 27 Dec 2026, although
      SECURITY.md, the issue template and the Code of Conduct point to it: a finder of a hole has no private way.
- [ ] **Repository page:** description, topics and homepage are empty; the Docker Hub page too.
- [ ] **Discussions** (optional): enable them for questions, then link them in `.github/ISSUE_TEMPLATE/config.yml`
      and SUPPORT.md.
- [ ] **Starter issues:** the labels `good first issue` and `help wanted` exist, issues do not.
- [ ] **Required checks on `main`:** add the check of the workflow `DCO` and, for pull requests that touch the app,
      the Android build. An approving review makes sense once there is a second maintainer.

## Android

- [ ] **Key of the free version** ([RELEASING.md](RELEASING.md), one-time setup, step 3). Until then no signed APK
      exists, and the F-Droid recipe (`Android-App/fdroid/`) is a draft with a placeholder key.
- [ ] **AGPL and the Google libraries of the Play build:** decide on
      [PROPOSAL-AGPL-SECTION-7.md](PROPOSAL-AGPL-SECTION-7.md) before the first outside contribution, with legal advice.

## External

- [ ] **OpenSSF Best Practices badge:** register at <https://www.bestpractices.dev/>, answer the questionnaire, add
      the badge line to README.md.
- [ ] **BrickLink, age of prices:** ask apisupport@bricklink.com whether prices up to 24 hours old and a price history
      are allowed ([THIRD-PARTY-DATA.md](THIRD-PARTY-DATA.md), "BrickLink"); then keep, shorten or drop them.
- [ ] **User agent for images:** ask Rebrickable whether its image server accepts `BrickInventory/<version>` (try it with
      `IMG_USER_AGENT`), then make that the default.

## People

- [ ] **A second maintainer** (GOVERNANCE.md, "Becoming a maintainer"): today one person holds merge rights and every
      release key. Add them to MAINTAINERS.md and CODEOWNERS, and as a second reviewer of the `release` environment.
