# Open-source to-do for the maintainer

Steps only the repository owner can take: they need GitHub settings, an external account or a
legal judgement. Tick them off in a pull request that edits this file.

## GitHub settings

- [ ] **Private Vulnerability Reporting** is on (Settings → Code security → Private vulnerability
      reporting). SECURITY.md, the issue template config and the Code of Conduct point to it.
- [ ] **Branch protection / ruleset for `main`:** require the checks `Sign-off (DCO)`, `CI` and
      `Sicherheit`, require one approving review (CODEOWNERS), block force pushes. The DCO workflow
      exists but only blocks a merge once it is a required check.
- [ ] **Sign off the open AI-generated commits** before merging them: the commits of the current
      branches carry `Co-Authored-By:` but no `Signed-off-by:`, so the DCO check is red on them.
      `git rebase --signoff origin/main` on the branch, then push, as the human who reviewed them.
- [ ] **Labels:** create `good first issue` and `help wanted` (GitHub suggests both to new
      contributors), plus `bug` and `enhancement` used by the issue templates. Mark three to five
      small, well-described issues as `good first issue` (for example a missing translation, a
      wording fix in an English doc page, a small UI polish).
- [ ] **Discussions** (optional): enable them for questions, and add a link in
      `.github/ISSUE_TEMPLATE/config.yml` and SUPPORT.md.
- [ ] **Code scanning** shows Scorecard results after the first run of `scorecard.yml` on `main`;
      the README badge works from then on.

## External

- [ ] **OpenSSF Best Practices badge:** register the project at
      <https://www.bestpractices.dev/>, answer the questionnaire (most answers are in SECURITY.md,
      CONTRIBUTING.md, GOVERNANCE.md, docs/CONTRIBUTING-RULES.md and the CI), then add the badge
      line it gives to README.md next to the Scorecard badge.
- [ ] **Data provider terms:** read the current API terms of Rebrickable, BrickLink and Brickset
      and check that the attribution in the UI (web: "More" page and login footer, keys
      `footer.data_sources` / `footer.trademark`; Android: `about_data_sources` /
      `about_trademark`) matches what they require. BrickLink's terms ask for a specific notice.
      The links in `docs/THIRD-PARTY-DATA.md` were not fetched when the page was written.
- [ ] **lego.com use:** decide whether the gift card balance lookup and the instruction downloads
      stay on by default (`LEGO_COM_REQUESTS`, default 1), and whether the brickinstructions.com
      fallback stays (see `docs/THIRD-PARTY-DATA.md`).

## People

- [ ] **A second maintainer** (GOVERNANCE.md, "Becoming a maintainer"): today one person holds
      merge rights and every release key, which is a bus-factor of one. Add them to MAINTAINERS.md
      and CODEOWNERS; consider a second reviewer for the `release` environment
      (docs/ANDROID-RELEASE.md mentions "Prevent self-review").

## Documentation

- [x] Translate the German documentation into English (README.md, CONTRIBUTING.md, SECURITY.md,
      Web-App and Android docs); English is the main version, German stays next to it as
      `<name>.de.md`. User-facing texts stay multilingual.
