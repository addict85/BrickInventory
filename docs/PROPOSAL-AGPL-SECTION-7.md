# Proposal: AGPL section 7 permission for Google libraries

**Status: proposal, not in force.** It changes nothing until the copyright holder decides. Get legal
advice first: this text was drafted without a lawyer and without access to the FSF's current wording.

## Why

The Play build of the Android app (`play` flavour) links libraries that are not free software: Google Play
services, Google Identity and ML Kit (18 libraries under the Android Software Development Kit License or the ML Kit Terms of Service; the app lists them under *Licences*). The app is
licensed under AGPL-3.0-or-later. As long as one person holds all rights, that person may ship the
combination. As soon as others contribute under the AGPL alone, it is unclear whether anyone may convey the
Play build. Section 7 of the AGPL allows the copyright holders to add a permission for this case.

The `foss` flavour contains none of these libraries and needs no permission.

## Draft wording

> Additional permission under GNU AGPL version 3 section 7
>
> If you modify this Program, or any covered work, by linking or combining it with Google Play services,
> Google Identity Services for Android or ML Kit (or a modified version of those libraries), containing
> parts covered by the Android Software Development Kit License or the ML Kit Terms of Service, the
> licensors of this Program grant you additional permission to convey the resulting work.

## What the owner has to decide

1. Whether to grant it at all, or to ship only the `foss` build.
2. The exact wording and list of libraries, checked by a lawyer against the FSF's template and the
   licences of the libraries.
3. Who must agree: every holder of copyright in the app. A right granted later does not cover contributions
   whose authors did not agree, so the decision is easiest **before** the first outside contribution.

## If it is accepted

- Add the text below the licence notice in `README.md` and to a file `LICENSE-EXCEPTION` beside `LICENSE`.
- State in `CONTRIBUTING.md` that contributions are made under the AGPL **with** this permission.
- Record date and decision in `GOVERNANCE.md` and delete this proposal.
