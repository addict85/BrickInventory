# Working rules for AI agents

The rules of this repository stand in one place, for people and agents alike:
[`docs/CONTRIBUTING-RULES.md`](docs/CONTRIBUTING-RULES.md). **Read it before the first change; it is
binding.** Where things are: [`docs/CODEBASE-MAP.md`](docs/CODEBASE-MAP.md). How a review is done and
graded: [`docs/REVIEW-STANDARD.md`](docs/REVIEW-STANDARD.md).

In short, because these are missed most often:

- Code, comments, test names, file names and commit messages are **English**. User-facing texts exist
  in German (Swiss spelling, «…», informal "du"), English, French and Italian, always all four.
- A comment says **why**, in two to five lines. History, measurements and finding numbers go into the
  commit message. Many short comments were chosen by a machine: whoever touches one rewrites it into a
  real reason.
- A test runs the code and names its **counter-check** in the header; see it red once. Tests about
  security, money, data loss and sync also get it as a patch.
- Generated files are regenerated, never edited.
- Run the checks for what you touched before every push
  ([list](docs/CONTRIBUTING-RULES.md#before-you-push)).

## What applies to agents only

- **Merge to `main` only when the maintainer explicitly says so**, for that pull request.
- **Never add a `Signed-off-by:` line.** Only a person can certify origin (DCO). Mark the commit with
  the `Co-Authored-By:` trailer of the tool.
- Never weaken, skip or delete a test, a limit or a check to get a green run.
- Never invent facts for the docs: say "not verified" where nothing was read or measured.
