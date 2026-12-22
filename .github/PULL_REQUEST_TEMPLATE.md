<!-- Thanks! Read docs/CONTRIBUTING-RULES.md once; it is short. Pull requests may be written in English or German. -->

## What and why

<!-- What changes, and why. The full story belongs in the commit message, not in code comments. -->

Closes #

## Checklist

- [ ] Every commit is signed off (`git commit -s`, Developer Certificate of Origin; checked by the DCO workflow).
- [ ] Web app (in `Web-App/`): `npm run lint`, `npm run format:check`, `npm run deps`, `npm run typecheck`,
      `npm run typecheck:frontend`, `npm run typecheck:tests` and `REQUIRE_DB=1 npm test` are green.
- [ ] Android app (in `Android-App/`): `./gradlew testDebugUnitTest detekt :app:lintRelease moduleEdgesCheck koverVerifyApp` is green.
- [ ] New or changed behaviour has a test that runs the code, and its header names the **counter-check**:
      what I broke on purpose and which test turned red.
- [ ] A changed API contract was regenerated with `npm run contract` (no hand edits to generated files).
- [ ] A new or renamed setting is in `.env.example`, `scripts/ops/env-setting.sh` and the docs.
- [ ] User-facing texts exist in de, en, fr and it.
- [ ] Code, identifiers and comments are English; comments say *why* in two to five lines.
- [ ] AI-assisted commits carry a `Co-Authored-By:` trailer naming the tool (GOVERNANCE.md).
