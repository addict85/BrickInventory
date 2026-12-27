<!-- Thanks! Read docs/CONTRIBUTING-RULES.md once; it is short. Pull requests may be written in English or German. -->

## What and why

<!-- What changes, and why. The full story belongs in the commit message, not in code comments. -->

Closes #

## Checklist

Run only what your change touches; CI runs the rest. Delete lines that do not apply.

- [ ] From a fork: every commit is signed off (`git commit -s`, checked by the DCO workflow).
- [ ] Web app touched (in `Web-App/`): `npm run lint`, `npm run format:check`, `npm run typecheck` and the tests
      of the area are green.
- [ ] Android app touched (in `Android-App/`): `./gradlew testDebugUnitTest detekt` is green.
- [ ] New or changed behaviour has a test whose header names the **counter-check**: what I broke on purpose
      and which test turned red. (The patch file is the maintainers' job.)
- [ ] New texts exist in de, en, fr and it, or I ask for help with a language here.
- [ ] A new setting or a changed API contract follows [the rules](../docs/CONTRIBUTING-RULES.md).
- [ ] AI-assisted commits carry a `Co-Authored-By:` trailer naming the tool.
