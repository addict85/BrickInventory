# Maintainers

| GitHub | Role | Areas |
| --- | --- | --- |
| [@addict85](https://github.com/addict85) | Lead maintainer | everything (web app, Android app, operation, releases, signing keys) |

How decisions are made and how to become a maintainer: [GOVERNANCE.md](GOVERNANCE.md).
Review assignment follows [`.github/CODEOWNERS`](.github/CODEOWNERS).

The project has a single maintainer today. Release signing keys (Docker image signing runs keyless
from `main`; the Android upload key and the Play account) are held by the lead maintainer alone;
see [docs/ANDROID-RELEASE.md](docs/ANDROID-RELEASE.md).
