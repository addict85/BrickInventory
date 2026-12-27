# Third-party data and services

Which outside services BrickInventory talks to, what it does with their data, and where their
terms are. **This page is not legal advice.** The terms of each provider are theirs and change;
the links below lead to them, and an operator who runs a server for others reads them
before doing so.

**Unverified:** nobody has checked this project against the providers' terms yet. The last attempt (27 Dec 2026)
could not open the pages of Rebrickable, BrickLink, Brickset, UPCitemdb and LEGO, so the links are untested and every
"assessment" below is the project's own view, not a reading of the terms. The check is an open task for the
maintainer ([OPEN-SOURCE-TODO.md](OPEN-SOURCE-TODO.md)).

All outgoing requests go through one function (`Web-App/src/infra/fetch.ts`) and only to the hosts
listed in `Web-App/src/infra/externalAddresses.ts`; every redirect is checked against the same list.
API keys are entered by an admin in the web app (Server administration) and stored encrypted.

## Overview

| Service | What the app fetches | Key | Code | Can be switched off |
| --- | --- | --- | --- | --- |
| Rebrickable | Catalog (sets, parts, colors, minifigures) via API v3; catalog CSV dumps; set and part images; links to instruction PDFs from the public set page | API key (admin) | `clients/rebrickable*.ts`, `clients/imageCdn.ts` | no key: catalog features stay empty |
| BrickLink | Price guide (market prices), item data, images | OAuth consumer key and token (admin) | `clients/bricklink.ts` | no key: no market prices |
| Brickset | Set details, barcode lookup, instruction links | API key (admin) | `clients/brickset.ts` | no key: no Brickset fallback |
| lego.com | Gift card balance; instruction PDFs hosted by LEGO | none | `clients/legoBalance.ts`, `src/vouchers/balanceLookup.ts`, `src/instructions/` | **`LEGO_COM_REQUESTS=0`**; the balance also by the administrator, off by default |
| brickinstructions.com | Page images of scanned instructions, assembled into a PDF when no other source has one | none | `src/instructions/instructions.ts` | administrator switch, off by default |
| UPCitemdb | Product title for an EAN/UPC barcode (trial endpoint) | none | `clients/upcitemdb.ts` | no |
| European Central Bank | Euro reference exchange rates | none | `clients/ecb.ts` | no |
| Google | Revocation list of Android key attestation | none | `clients/googleAttestation.ts` | no (security check) |

The Android app itself talks only to the user's own server (and Google Play services for
barcode scanning and passkeys); it shows the data the server fetched.

## Rebrickable

- API documentation and terms: <https://rebrickable.com/api/>; site terms: <https://rebrickable.com/terms/>;
  data downloads: <https://rebrickable.com/downloads/>.
- **What the app does:** each installation uses the operator's own API key, counts calls per day
  (`src/externalSources/apiQuota.ts`) and throttles them (`rateLimiter.ts`). Images are served
  through the server's own image proxy with a size-limited cache, so a browser never contacts
  Rebrickable directly. The public set page is read once per set to find instruction links.
- **User agent:** the API and the set page see `BrickInventory/<version>`. Requests to the image servers
  (`cdn.rebrickable.com` and the other image hosts) name a browser, because they answered an own name with 403;
  `IMG_USER_AGENT` in `.env` replaces it for every image request.
- **Attribution in the app:** the web app ("More") and the Android app (Settings → Privacy) name
  Rebrickable as a data source.

## BrickLink

- API: <https://www.bricklink.com/v3/api.page>; consumer registration (where the API terms are
  accepted): <https://www.bricklink.com/v2/api/register_consumer.page>.
- **What the app does:** reads the price guide and item data with the operator's own OAuth
  credentials; prices are stored as price history in the database. Item pages are linked, not
  copied.
- **Attribution in the app:** named as a data source, with the sentence that the providers do not
  endorse or certify BrickInventory. Whether BrickLink asks for a specific notice, and with which wording, is
  unverified.

## Brickset

- API v3 documentation: <https://brickset.com/article/52664/api-version-3-documentation>; key request:
  <https://brickset.com/tools/webservices/requestkey>; site terms: <https://brickset.com/terms>.
- **What the app does:** uses the operator's key, sends it by POST (never in the address), respects
  a daily quota and queues sets for later when it is used up (`bricksetResubmission.ts`).
- **Attribution in the app:** named as a data source.

## lego.com

LEGO® is a trademark of the LEGO Group, which does not sponsor, authorize or endorse this project.
LEGO's policy on the use of its trademarks by fans: <https://www.lego.com/legal/notices-and-policies/fair-play>;
legal notice and terms of use: <https://www.lego.com/legal/legal-notice>.

### Gift card balance (`clients/legoBalance.ts`)

- **What it does:** on a user's request (and once a night for cards with a PIN), the server opens
  LEGO's public balance page, obtains a guest token and asks LEGO's web GraphQL endpoint for the
  balance of the card, with a browser user agent, because the endpoint answers nothing otherwise.
- **Limits built in:** only `www.lego.com`, one lookup every 30 seconds across all accounts,
  20 per account and hour, a 30-minute pause as soon as LEGO's bot protection answers, card number
  and PIN redacted from every log line (`src/vouchers/balanceThrottle.ts`).
- **Assessment:** this is **not a public API**. It uses an interface built for LEGO's own website,
  identifies as a browser, and LEGO may change or block it at any time or regard automated use as
  against its terms. The risk is carried by the operator; a block only affects the balance lookup.
- **Switch:** off on a new installation; the administrator turns it on under Settings → Schedules and
  prices → Lookups at sites without an interface. Installations that had accounts before this switch existed keep the
  lookup. `LEGO_COM_REQUESTS=0` in `.env` turns it off whatever the administrator chose. Switched off, the
  button answers "switched off on this server" and the nightly run checks no card. Vouchers can still be recorded and
  tracked by hand.

### Instruction PDFs (`src/instructions/`)

- **What it does:** when a set is added, the jobs process looks for building instructions: links
  from the Rebrickable set page (PDFs on `cdn.rebrickable.com`), from Brickset (often on
  `lego.com` / `assets.lego.com`), and LEGO's building-instructions bucket
  (`bdpinstructions.s3.amazonaws.com`). Found PDFs are downloaded once per set and shared by all
  accounts of the installation; a manual reload is allowed once per set and day.
- **Assessment:** the PDFs are LEGO's copyrighted works, published by LEGO for free download.
  Keeping a copy on a private server for the household's own use is what the feature is for;
  offering them to the public (for example through an open share) is the operator's
  responsibility.
- **Switch:** `LEGO_COM_REQUESTS=0` stops every download from LEGO's hosts (`lego.com`,
  `www.lego.com`, `assets.lego.com`, the BDP bucket). The instruction then keeps only its link,
  which the user opens in the browser.
- **brickinstructions.com** is a third-party site with scans of instructions. It is only asked
  when Brickset has no instructions for a set; its page images become a PDF. It has a switch of its own in the
  same place as the balance lookup, off on a new installation and on where accounts existed before. `LEGO_COM_REQUESTS`
  does not cover it, because it is not a LEGO host. Switched off, already stored PDFs stay.

## Other services

- **UPCitemdb** (<https://www.upcitemdb.com/>): the free trial endpoint resolves a barcode to a
  product title for the barcode lookup; its limits apply per server address.
- **European Central Bank** (<https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html>):
  public reference rates for currency conversion.
- **Google** (`android.googleapis.com/attestation/status`): the public revocation list for Android
  key attestation, needed to trust a device key.

## Personal data

None of these services receives account data of BrickInventory users. Set numbers, part numbers
and barcodes go to the catalog services; the gift card number and PIN go to LEGO only for the
balance lookup. Details: [PRIVACY.md](../PRIVACY.md).
