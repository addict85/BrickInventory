# Reporting security vulnerabilities

*[Deutsch](SECURITY.de.md) · English*

Please do **not** report a suspected vulnerability as a public issue; report it
confidentially via GitHub instead: in the repository under **Security → Report a vulnerability**
("Private vulnerability reporting").

Helpful details:

- the affected component (web app/server, Android app, operation with Docker/Caddy) and version
  or commit,
- steps to reproduce or a proof of concept,
- the impact as you assess it.

**Process:** receipt acknowledged within 7 days; assessment and plan within
30 days. The fix ships in the next release; afterwards we publish a
GitHub security advisory and credit you if you wish. Please give us time until the fix, but at most
90 days, before you publish details.

**Supported** are the current minor version and, for three months after its successor
appears, the previous minor version with security fixes (details in
[`SUPPORT.md`](SUPPORT.md)). Android app: the latest version in the Play Store; APKs attached to older
GitHub releases are no longer updated.

**In scope:** everything in this repository. **Out of scope:** vulnerabilities in third-party services
(Rebrickable, BrickLink, Brickset, LEGO), attacks that require full access to the server or an
unlocked device, and findings of automated scanners without a demonstrated impact.

The threat model, the protective measures and the residual risks carried on purpose are in
[`docs/SECURITY-DESIGN.md`](docs/SECURITY-DESIGN.md); whatever is listed there as a residual risk is known. This includes
the exemption of known addresses from the per-address lock (the per-name lock and the daily limit still
apply), the missing revocation check of the Android app under a private certificate pin, and
that without the "strict lock" the app lock only covers the interface (the data keys then depend
on the device lock; on a fresh install with a screen lock the strict lock is on).
The flows of sign-in, pairing, signed requests and shares are shown in
[`docs/security-flows.md`](docs/security-flows.md).
