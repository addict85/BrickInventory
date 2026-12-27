# Governance

BrickInventory is a small project. This page says who decides what, how that changes as the
project grows, and how AI-generated code is handled.

## Roles

- **Users** run the server or the app and report problems or ideas (issues, see [SUPPORT.md](SUPPORT.md)).
- **Contributors** send pull requests from a fork. Every commit carries a sign-off under the
  [Developer Certificate of Origin](CONTRIBUTING.md) (checked by the `DCO` workflow).
- **Maintainers** ([MAINTAINERS.md](MAINTAINERS.md)) review and merge, cut releases, hold the
  release keys and enforce the [Code of Conduct](CODE_OF_CONDUCT.md).

## How decisions are made

Today the project has **one maintainer** who decides (a "benevolent dictator" model).
In practice:

1. Small changes (fixes, docs, tests) are decided in the pull request review.
2. Larger changes (new feature areas, API contract changes, a new dependency in the server or the
   app, changes to the security model) start as an issue. Architecture decisions are written down
   as an ADR in [`Web-App/docs/adr/`](Web-App/docs/adr/); security decisions and accepted
   residual risks in [`docs/SECURITY-DESIGN.md`](docs/SECURITY-DESIGN.md), in the same pull request.
3. The maintainer explains a rejection in the issue or pull request.
4. Rules that a tool can check go into the tool (Biome rules, dependency-cruiser, detekt, Lint,
   `moduleEdgesCheck`, zizmor, `release-guard.js`), not into a review checklist.

Once there are at least three maintainers, decisions that cannot be settled in review are taken
by lazy consensus among maintainers (no objection within seven days), and failing that by simple
majority. This file is changed by pull request, approved by the lead maintainer.

## Becoming a maintainer

A contributor can be invited as maintainer after a sustained record of good contributions, as a
rule at least ten merged, non-trivial pull requests over three months or more, including reviews
of other people's work. The lead maintainer proposes the invitation in an issue; new maintainers
are added to `MAINTAINERS.md` and `.github/CODEOWNERS` in a pull request. A maintainer who is
inactive for twelve months becomes emeritus and can return on request.

Access to release secrets (Android upload key, Play account, Docker Hub) is separate from merge
rights and is granted only when a second person is needed for releases.

## AI-generated code

This is what happens today, not what would be ideal:

- **Most of the code and the docs are written by an AI agent** (Claude Code) on the maintainer's
  instructions. Such commits carry a `Co-Authored-By:` trailer that names the tool; many have `Claude`
  as author.
- **The maintainer decides what is built and what is merged.** An agent works on a branch, never pushes
  to `main`, and merges only when the maintainer explicitly says so for that pull request. One
  exception: signed Dependabot updates of the base images merge by themselves once every check is
  green (`image-updates.yml`).
- **Do not assume that a person has read every line.** Pull requests of the project itself are often
  large, and no line-by-line review is recorded. `main` requires green checks, but no approval, because
  there is no second maintainer who could give one.
- **What is checked instead:** tests that run the code and were seen to fail (counter-checks), static
  analysis, secret-free builds, vulnerability scans and a baseline scan of the running server; and from
  time to time a full review by AI agents, graded by [`docs/REVIEW-STANDARD.md`](docs/REVIEW-STANDARD.md).
  Required on `main` are the web suite with its load and browser budgets, CodeQL, Trivy, the image pins
  and ZAP. The Android build and tests run on pull requests that touch the app but are not a required check.
- **No sign-off by an AI.** A commit of an agent carries no `Signed-off-by:`; the DCO check therefore
  covers pull requests from forks only. The maintainer answers for the project's own branches.
- **Contributors may use AI too**, under one condition: you have read the result and can explain it. The
  same checks apply.

A human review of the security-relevant parts is the most useful help this project could get.

## Code of Conduct

All spaces of the project follow the [Code of Conduct](CODE_OF_CONDUCT.md).
