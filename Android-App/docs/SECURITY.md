# Privacy and security of the app

*[Deutsch](SECURITY.de.md) · English*

Whom the app talks to, how it secures the network, what it stores on the device and how it protects itself against tampering. The rules behind this are in [INVARIANTS.md](../INVARIANTS.md).

## Privacy: whom the app talks to

- **Your server** — everything that belongs to the account. Images, too, come only via its
  proxy; the image client lets no request to a CDN through (`network/util/ImageHosts.kt`).
- **Google Play services** — barcode scan (ML Kit, loaded on demand) and passkeys
  (Credential Manager). Barcode scan and text recognition run on the device. The path
  through which ML Kit reports usage statistics to Google (datatransport, backend `cct`
  to `firebaselogging.googleapis.com`) is removed by the app manifest; the check
  of the finished APK (`tools/manifest-check.py`) is red as soon as it is back.
  What the Play services send in their own process is governed by Google.
  None of this applies to the free version without a store: it contains no Google services, reads barcodes
  with ZXing and no printed numbers, and offers passkeys only from Android 14; the app's privacy card says so.
- **Server of a shared collection** — only when you open a share
  (`feature-share`, without an account and without your own server): request the code mail, confirm the code,
  then the shared lists and images with `Authorization: Share …`.
  A separate client per share server, without the account's guard (the account token
  never goes there) and without user CAs.
- **Browser targets** (BrickLink, manufacturer instructions) — only on a tap.

The app shows the same list under Settings → Privacy.

## Network security

**Only https.** The release app sends nothing unencrypted. Two lines of defence:
the guard (`network/di/ServerGuard.kt`) aborts every http request before the network,
and the network security config (`app/src/main/res/xml/`) forbids plain text
for all hosts. Only the debug build may use http to `localhost`, `127.0.0.1` and
`10.0.2.2` (emulator), defined in `app/src/debug/res/xml/` and
`NetworkPolicy.DEVELOPMENT_HOSTS`. A still stored `http://` address
leads to the setup at start with instructions (scan the QR code again or
enter an https address).

**Whom the app trusts for its own server** (`security/ServerTrust.kt`):

| Way | What happens |
| --- | --- |
| QR code with `fp` | The fingerprint (SHA-256 of the public key of the operator's own root) already applies to the first request; it is stored only after a successful sign-in. A code can come from anyone: without typing it applies only if it points to a system root (whose chain must be publicly valid anyway) or equals the already confirmed pin. Otherwise the dialog requires a comparison with the web app, at the first setup as with a deviating pin: after the scan the app draws a six-digit random number (`CompareCode.nonce`), you type it into the web app below the QR code, the web app shows the comparison code `SHA-256("brickinventory-compare:v1:" + fp + ":" + number)` → 6 digits (`shared/pairing-compare-code.json`), the app shows its own from the code's `fp`, and “Matches” confirms. Because the number only arises after the scan, a planted code has already fixed its key: it matches the web app's code with 10⁻⁶ per attempt; precomputed keys raise this at most to the order of 10⁻⁵, and even whoever sees the web app's screen gains nothing. Residual risk: whoever taps “Matches” without looking checks nothing — as with every short comparison. The last 32 hex characters (128 bits) from the web app (menu under the name → Android app → Server certificate) remain behind “Type the check code instead”. |
| QR code with `leaf` | Newer web apps additionally name the key of the server certificate. As long as the code is held, the server must show exactly this key, otherwise nothing goes out and the dialog “The server does not match the QR code” cannot be confirmed. If it matches and the chain is publicly valid (first contact or a new key under a system root), the code answers the question itself (`QrPinRules.afterCertificateQuestion` → `confirmByLeaf`, the same comparison as a scan in the dialog), without a second scan and without typing. Root and leaf are only held meanwhile (`HeldPins`) and stored only after confirmed pairing and the yes to the account; if pairing fails or ends before, nothing remains. Under an unknown or user CA, or if another pin already applies, `leaf` answers nothing: a code can come from anyone, and the dialog requires typing as with `fp`. Codes without `leaf` (older servers) and unknown fields are read by the app as before. |
| Address by hand | At the first contact the handshake aborts before anything is sent. A dialog shows the fingerprint in the same notation as the web app in the menu under the name → Android app → Server certificate (`AB:CD:…`): for a chain the system knows (public CA), that of the root from the system store, otherwise that of the topmost certificate of the chain. It is stored only when the fingerprint has been copied (certificate details of the browser on the computer, topmost certificate) or a QR code of the web app matches: the certificate code over the whole fingerprint, the sign-in code under More → Android app via its `leaf` (all 32 bytes against the shown leaf, also under a public CA). Scanning is the main way in the dialog; typing is behind “Without QR code” — on all Android versions: it is not established that the system enforces Certificate Transparency also on the app's own TrustManager path, so a tap is never enough. |
| Certificate different later | If no chain matches the stored fingerprint any more, nothing goes out. The dialog shows the previous and the new fingerprint; it is taken over only if you copy at least the last 32 hex characters of the new one from a second source (web app or certificate details of the browser) — or via a new QR code. |
| New server key under a public CA | If a system root is pinned, the app additionally remembers the key of the leaf (second pin, `host:port#blatt`). If the server later shows a different one, nothing goes out — even if the same intermediate certificate signed it: whoever briefly controls the DNS entry or DynDNS name gets a certificate from exactly this intermediate. The dialog “The server has a new key” names both; it is taken over only with the certificate code or sign-in code of the web app (scan, main way) or with a copied new fingerprint, silently only via a code with `fp` from the signed-in screen. Older versions without a second pin remember it at the next connection. |
| Signed in already | Before the dialog opens for a first contact, a new server key or a changed root, the app asks the server for a proof made with the sign-in it already has (`ServerProofClient`, `ServerProof`). The request goes over a connection of its own that carries nothing else, follows no redirect and ends after six seconds; it holds a random nonce and a hash that names the token, never the token or the hash the server stores. If the proof is valid and names exactly the key of this handshake, root and leaf are remembered as after a scanned code and the request goes on. If it names another key, nothing goes out and the dialog “Another server is answering” cannot be confirmed. In every other case (older server, no answer, invalid proof, signed out, pairing in progress) the dialog opens as described above; the same question then waits a minute before the server is asked again. While the token cannot be read (locked) the connection fails without a question. Only under a publicly valid chain, never for an unknown or user CA, and never over a code just scanned. A passkey is no confirmation: it proves the user to the server, not the server to the user, and can be passed on. How the server finds its key: `docs/SECURITY-DESIGN.md`, “The server proves itself”. |

The decision is made in one place: `decideTrust` (`security/TrustDecision.kt`) is a pure function over the
facts of a handshake (pin, origin from a code, leaf pin, kind of chain) and returns `Trusted`,
`TrustedRecordingLeaf`, `Ask` (question to the human) or, without a host, `Refused`; `PinTrust` only collects
the facts and carries out the result. `TrustDecisionMatrixTest` checks every row of the table,
`CertificatePinTest` the same ways over real TLS.

The fingerprint dialogs explain in simple words what it is and, in
three steps, where it is shown in the web app (texts `cert_text_*`, `setup_qr_pin_type`).

Under a pinned own CA only a leaf that may identify a server is accepted
(EKU `serverAuth` or no EKU at all).

Because under an own CA the root is pinned and not the leaf, the pin
survives every renewal of the server certificate. Under a public CA the reverse proxy should keep its key
when renewing (`Web-App/docs/ops/UPGRADE.md#schluessel-behalten`); then the regular renewal does not ask. A new key asks, even under
an intermediate certificate seen before: an attacker with brief control over DNS
would otherwise silently get their own key pinned. The exception is an announced
key: the server names it with `TLS_NEXT_SPKI` in the header `X-Tls-Next-Spki`, the app
remembers it only via a connection with the pinned leaf (`NextLeafAnnouncement.kt`)
and later accepts it under the same public chain without asking
(`TrustDecisionTableTest`, `NextLeafAnnouncementTest`). The question is answered most easily by
the QR code in the menu under the name → Android app → Server certificate of the web app (scan in the dialog). Operators
with their own proxy also renew with the same key (certbot `--reuse-key`,
`Web-App/docs/ops/COMPOSE.md`). If the root changes within a family (ISRG Root X1 → X2, GTS R1 → R4
etc.), it does not ask; the families are fixed in `CA_FAMILIES`, not in the freely
choosable `O=` of the subject. That stays, because the leaf pin behind it still requires the known
server key: a root change lets no new key through, it only spares
the question when the CA switches its chains. Other hosts are checked only by the system CA list.
User-installed CAs count only if the user explicitly switches this on in the settings.

**Links from outside.** Shared collections open via `brickinventory://share/{host}?h=…&fp=…`. Any other app can
register this scheme as well; verified https app links (`assetlinks.json`, `autoVerify`) do
not work, because every operator has their own domain and the app only learns it at sign-in, whereas the verification
requires the domain in the manifest at build time. A link is therefore never a trust anchor: `fp` is only a hint.
It applies without intervention only if it points to a system root (whose chain must be publicly valid anyway) or
equals the already stored pin of a share of this host; otherwise the code step shows the fingerprint,
sends nothing and requires the last 32 hex characters from a second source (`ShareRepository.pinPending`,
`foreignPinCounts`, `RedeemPinTest`). With a local address even a system root only counts once typed. An
unknown host appears first as «Fremder Server» (foreign server) and needs an explicit “Trust this server”
(`ForeignHostTest`). Typing instead of a mere confirmation dialog, because a tap is exactly what a
planted link needs. Details: `docs/APP-LINKS.md`.

**No revocation under an own pin.** Under a pinned own CA the app checks
no revocation (`chainMatchesPin`, `isRevocationEnabled = false`): an internal CA usually
publishes neither a revocation list nor OCSP, and a query would reveal the
server to third parties. A stolen key of the own CA stays valid until the operator
creates a new root and the devices pair again (scan the QR code or type the fingerprint);
a stolen leaf until it expires. Under a
system root, whatever Android itself checks applies.

**Device-bound token.** After every sign-in the app creates its own request key in the keystore
(EC P-256, TEE, not exportable, without user authentication) and deposits it with key attestation at the server
(`RequestBindingImpl`). From then on the guard signs every request with a token in the header `X-Request-Proof`:
method, path with query, time, nonce, SHA-256 of the sent body (also multipart) and of the token
(`network/util/RequestProof.kt`). A token from a backup or a proxy log is useless without the key,
also for exchanging. TEE instead of StrongBox, because every request is signed; without an unlock condition,
because outbox, widget and price alert also send while the device is locked. Signing out deletes the key. Accesses from
older app versions stay unbound until the next sign-in (`docs/SECURITY-DESIGN.md`, “Device-bound
app tokens”). A request goes out without a signature only if there is no key: if the existing
key throws (`SigningFailed`), the request stays on the device. An unreadable or invalid key ends
the access with the same answer the server would give (401 `request_proof_required`, `keyLost`), and the app asks
for a new sign-in; a busy keystore counts like a network error, and the outbox tries again later.
A device without key attestation sends its key with only its own certificate; whether that is enough is the operator's
choice (`REQUEST_KEY_WITHOUT_ATTESTATION`). If the server refuses for good (`attestation.permanent`), the app stops trying,
keeps the cause (`BindingState.REFUSED_*`) and names the setting that helps at the sign-in, on the device page and when
the server ends the access, instead of asking for a new sign-in. Checked: `RequestKeyBindingTest`,
`SessionServiceStepsTest`.

**Keys without user authentication (deliberate).** Neither the token key (`KeystoreTokenVault`) nor the
request key (`KeystoreRequestKey`) requires a fingerprint or PIN per use: outbox, widget, price alert
and sign-out jobs run without a user in the background and must read the token and sign every request. An
authentication per use would mean that none of this works, and a time window after unlocking would protect
nothing against code with the app's UID. On the other side: the token key works only while unlocked
(`setUnlockedDeviceRequired`, exception without a screen lock see below), the request key is not
exportable, and a copied token is useless without it; plus rotation, a 90-day maximum lifetime and invalidation on the
server. Whoever executes code with the app's UID can use both, but cannot carry them off the device.

**Logcat.** The app writes only via `core-resources/src/main/java/ch/brickinventoryapp/resources/log/AppLog.kt`, and only in the
debug build; there the network trace shows the request and status line, never bodies,
and blacks out `Authorization`, `Cookie` and `Set-Cookie`. In the release R8
additionally removes all `android.util.Log` calls (`proguard-rules.pro`).
Raw paths to Logcat (`android.util.Log`, `println`, `System.out`/`System.err`,
`printStackTrace()`) are found by the detekt rule `RawLog` outside the wrapper and the tests.

## Data on the device

Whatever belongs to the account lies encrypted with a key from the keystore
(`security/StoreKey.kt`, AES-GCM, derived per purpose and bound to file name and
purpose). Like the token, the store key is wrapped under a keystore key
with `setUnlockedDeviceRequired` (`UnlockVault`, alias
`brickinventory_ablage_entsperrt`): a process that restarts while the device is locked
reads neither stock nor purchase prices. A key of older versions (alias
`brickinventory_ablage`, without the condition) is re-wrapped at the first access while the device is unlocked,
the same key, nothing is lost (`StoreUnlockedTest`);
afterwards the old alias is deleted, likewise `brickinventory_auth_token` for the token.
The app never creates a missing old key anew; the old stock then counts as
gone (`KeystoreLegacyStockTest`). The keystore ciphertexts carry an AAD (`a1:`); older ones
without stay readable and are re-encrypted at the first access. While locked a
store reports “locked” (IOException) instead of “unreadable”, so that nobody deletes its files.
The outbox lies in the same database: sending needs the token anyway, and that
also opens only while unlocked; a running process keeps both in memory.

| Store | How |
| --- | --- |
| Stock (Room) including figures and catalogue metadata | SQLCipher |
| Widget figures | `TrustCipher.encryptDetail` (key of the details, only unlocked; `WidgetPrefs.setWidgetStatus`) |
| Preview store `files/vorschau/` | `StoreCipher`; plain text of older versions is discarded |
| Image cache `cache/image_http_cache` | OkHttp cache on `EncryptedFileSystem`; Coil no longer has its own disk cache, and a plain-text leftover of older versions is dropped at start |
| Voucher PDF (number, PIN) | never on disk: loaded into memory, rendered from a memfd that goes away with the viewer or the process |
| Building instructions `cache/anleitung_*.bin` (at most 500 MB) | `EncryptedFileSystem` (purpose `anleitungen`, bound to the file name, end marker); shown from an area without a name (see below); deleted at sign-out, plain text of older versions (`pdfview_*`) at start |
| Guest accesses of shared collections (`shared_prefs/guest_shares.xml`) | one ciphertext under a separate keystore key `brickinventory_share_guest` (unlocked, `GuestVault`), separate from the account token: guest token, server, `fp`, SHA-256 of the link, name of the sharing person, areas, expiry date. The shared lists and images never lie on disk, only in memory (`ShareRepositoryTest`). Per share a separate signing key in the keystore (`guest_request_<id>`, `GuestKeys`, without attestation): its public part goes to the server as `request_key` when confirming, and every guest request carries `X-Request-Proof` (`GuestProof`); a copied guest token opens nothing. Gone with “Remove” (`GuestBindingTest`) |
| Parts list PDF `files/pdf/teileliste.bin` | AES-GCM (store key, purpose “teileliste”); the target app reads via the non-exported `PartListsProvider` from memory (proxy descriptor), never plain text on disk; deleted after 30 minutes (WorkManager, plus at start and at sign-out); afterwards and at sign-out the app withdraws every read permission on the URI (`revokeUriPermission`) |

**Showing instructions:** `PdfRenderer` needs a descriptor in which it
can seek. Up to 64 MB the viewer decrypts into a memfd; above that
(instructions are up to 300 MB) into a file under `cache/anleitung_anzeige/`,
whose name is deleted before the first byte of plain text goes in. A
memfd of this size would occupy the app's working memory and make it the
first victim of the low-memory killer. The plain text is then only reachable via the
open descriptor, i.e. for whoever is already inside the app's process;
it goes away with the viewer or the process. Printing and
downloading exist only for instructions, not for vouchers (the
print dialog can “Save as PDF”).

**Signing out:** first the token goes, then running PDF exports and import watches are ended (`SessionWork`), so that
none of them puts a file or a notification back; token, stock including figures and outbox, previews, both
image caches, PDFs, widget figures, crash reports and all of the app's messages are
gone afterwards, as is the price alert's marker. Finally `StoreKey` renews the
key (file and keystore alias new): whatever was encrypted with the old one, including
deleted remains on the flash, is no longer readable. `LogoutCleansEverythingTest`
checks this by execution. Guest accesses of shared collections do not belong to the account and have
their own key; but if they opened without a sign-in, the next person at the
device would see other people's collections. Therefore the sign-out offers “Also remove ‘Shared with me’”,
on by default. The choice travels as `GuestShares` into the sign-out; there the removal is
a step of its own (`GuestSharesStep`, `CleanupOrder.GUEST_SHARES` right after the end of the session),
which `DevicesCleanup` enforces like every other: every access ends its guest session on the server,
then the store is emptied completely, including unreadable entries and the confirmed foreign servers
(`ShareRepositoryImpl.removeAll`). Whoever wants to keep them unticks the option. Deleting the account
always removes them. Other sign-outs (session expiry, password change, server change) keep
them. “Remove” in “Shared with me” does the same for one access.

**Token and stores under `setUnlockedDeviceRequired`** (`UnlockVault`): price alert,
widget and outbox work in the background only in a process that has been running since the last
unlock; one restarted while the device is locked waits until unlocking
(`readToken`, retreat via WorkManager). The rest is cushioned by rotation with
reuse detection on the server and the hard maximum lifetime of 90 days.

**Exception without a screen lock:** Android 12–14 refuses `setUnlockedDeviceRequired`
on a device without a screen lock (“System error”). There `KeystoreTokenVault` creates
the key without this condition; otherwise nobody without a lock could sign in. Such a
device is never locked, so the condition would protect nothing there, but the token
then lies under a weaker key. The settings (app lock) say so
on a device without a lock. If a lock is set up later, the app rewrites under
the strict alias (suffix `_sperre`). With a screen lock an error stays an error.

**Pins and user CA switch encrypted:** they lie in a separate file `trust_state.xml`, separate
from design and widget (`design_spiegel.xml`, where older versions kept them; the first access moves them
unchanged, the seal stays valid, `TrustSealTest`), as `TrustCipher` (AES-GCM, bound to the name of the entry) under a
separate store key (`vertrauen.schluessel`), which signing out does not renew:
a pin belongs to the server, not to the account. Whatever cannot be decrypted
counts as “no pin” or “switch off”; the user then confirms again. Plain text
of older versions is taken over once and deleted, plain text appearing later is only
deleted (`TrustEncryptedTest`). Whoever executes code with the app's UID
can still use the keystore like the app.

**Seal over pins and switches:** the key of `vertrauen.schluessel` also works while locked, because every
TLS connection (also a revocation in the background) asks for the pins. So that nobody who can only use this key
slips in their own pin or “user CAs on”, the whole set of trust entries carries an HMAC
(`vertrauen_siegel`, `TrustCipher.seal`) under a key from `angaben.schluessel` that works only while unlocked.
`DeviceTrust` checks it at the process's first unlocked access and before every write; if it does not match or
is missing, all pins and the switch are dropped, and the user confirms the server again (certificate question). While locked,
the entries apply unchecked until then: TLS cannot wait for the unlock. What the app itself records while locked (the
key of an announced certificate, a new announcement) cannot be sealed, so it stays in memory, applies there and is
written with its seal at the first unlocked access of the same process; if the process ends before, the next connection
records it again. Written without its seal, it would cost every pin at the next unlocked start. Entries and seal go into the file in one write. If the seal turns out
broken, what is held in memory falls with the set, because it may have come over a connection only a planted pin let
through. An installation from before the seal confirms its server once again; a silent takeover could be forced by
deleting the seal
(`TrustSealTest`).

**Crash reports in plain text, without message texts:** `CrashRecorder` writes the last three
crashes to `noBackupFilesDir/crashes`, so that someone without adb can read a report and share it
themselves. The handler runs before Hilt and before the keystore; a crash exactly there should
still be recorded, hence no encryption with `StoreCipher`. In return
the report contains only classes and call sites, no texts of the exceptions (they can carry server responses,
names or set numbers), and signing out deletes it (`CrashRecorderTest`,
`LogoutCleansEverythingTest`). Of an ANR it keeps only the header lines of the threads and the call sites
of the own packages (`ch.brickinventoryapp.`); device identifier, memory details and foreign frames are dropped
(`CrashRecorder.ownFramesOnly`).

**No self-update:** the app comes via Google Play, which updates it, or as the free version without Google
services from the GitHub release (`BrickInventory-foss-<version>.apk`, signed with a key of its own). The free
version tells nobody about a new release and says so in its settings: whoever installs it by hand has to look there for updates, security
fixes included, or let a tool like Obtainium do it (F-Droid once it is listed there).
It does not download or install an APK itself and does not request `REQUEST_INSTALL_PACKAGES`
(`LibraryComponentsTest`, `tools/manifest-permissions.txt`).

## Tamper protection (MASVS-RESILIENCE)

Deliberately no root, debugger, hook or Play Integrity check. The app is
open source and self-hosted; whoever examines it on their device is as a
rule its owner. Such checks can be bypassed with Frida or Magisk
and lock out users of custom ROMs without protecting the data. What they
should protect is handled elsewhere: the server checks every access,
local stores are encrypted, updates come signed via Google Play. MASVS-R is not targeted; the device integrity that
counts for sensitive steps (locked bootloader, verified boot, genuine
app) is checked by the server via the key attestation of the device key
(`docs/SECURITY-DESIGN.md`, “Android: resilience”).

**No Play Integrity, also under Play:** the app comes via Google Play, but an
integrity verdict can only be checked by whoever has the key of the Google Cloud project behind the Play account;
the self-hosted server of every operator does not have it. Devices without Google services
(GrapheneOS, /e/) would be locked out, and every call would give Google device signals. It would protect
nothing that the server does not check anyway (rights per request, key attestation).
Reasoning and state: `docs/SECURITY-DESIGN.md`, “Android: resilience”.

**App lock:** a privacy screen for the interface, not encryption. It
covers the app after the chosen time in the background; background work keeps
running, and the data is protected by the keystore (see “Data on the device”). Without the strict lock no
key depends on it: token, store and database open with the
device's screen lock (`setUnlockedDeviceRequired`). Whoever holds the unlocked device
sees nothing behind the app lock, but code with the app's UID
still reads the data; without a screen lock only the interface protects. The
widget hides its amounts as soon as the lock can take effect
(`AppLock.hiddenWidget`). Only a signature of the own keystore key unlocks
(biometrics or screen lock, `CryptoObject`); the state on disk carries an
HMAC seal from the keystore (`AppLockStore`). Whoever changes the file to “unlocked” or “off”
breaks the seal, and the app starts locked. If the process ends while the app is in front, without
going to the background first, the next start locks as well: there is no time to count from.

**App PIN (devices without a screen lock):** a key derived from the PIN wraps the store key a second time
(`AppPin`, `PinVault`). From the third wrong try on the next one waits; the wait runs by the monotonic
clock and starts over with the device, so setting the clock forward skips nothing. After the tenth,
no PIN opens any more: the app renews the store key, puts the revocation of the token into the queue, deletes the
token without waiting for the server, clears the rest and removes the PIN last (`AppPinSwitch`). If the
process ends in between, the app stays locked and the next start finishes (`AppPinSwitchTest`). While the
PIN is due, the widget hides its amounts (`hiddenByLock`).

<a id="strict-lock"></a>
**Strict lock (on for a fresh install with a screen lock):** Settings → “Also lock the data”. The
store key (SQLCipher stock, encrypted files) then additionally lies under a
keystore key with `setUserAuthenticationRequired(true)` and
`setUserAuthenticationParameters(60 s, BIOMETRIC_STRONG or DEVICE_CREDENTIAL)` (`StrictLock`,
`StrictVault`, prefix `s1:` in `ablage.schluessel`). Consequences:

- If the app goes into the background, it discards the keys in memory and closes the database
  (`LockWipe`). Reopening works only within 60 s after an authentication (app lock or
  unlocking the device); otherwise the app locks immediately on return (`AppLock.lockNow`).
- Outbox (`OutboxWorker`) and widget wait with `Result.retry()`: `DeviceLock` reports “locked” as long as
  the strict key releases nothing; the database throws `StockLocked`, flows wait at the gate.
  The price alert only needs the token and keeps running.
- After a new fingerprint or face only the screen lock opens the app lock, the strict data and the step
  confirmation, once; then the new finger counts too. The Keystore does not do this by itself:
  `setInvalidatedByBiometricEnrollment` has no effect on a key that also accepts the screen lock, as all of these do.
  A key of its own that only biometrics could open (`BiometricEnrollment`, never used for anything else) is
  invalidated by the enrolment, and as long as nobody has confirmed with the screen lock, `WatchedKey`
  keeps the strict key shut (nothing is lost) and the prompts offer no biometrics (`WatchedUnlockKey`,
  `BiometricScreenLock`). Residual risk: this is the app's decision, not the Keystore's, and whoever knows the
  screen lock can confirm the finger. It shows the owner that one was added. The first check after installing or
  updating takes the enrolment of that moment as given.
- If the screen lock is removed, the strict key goes with it: store and not yet sent outbox count as gone;
  `StrictLock` creates a new key and the app reloads the collection from the server.
- Switching on and off asks for fingerprint or screen lock and only re-wraps the store key
  (`StoreKey.rewrap`); the database is not re-encrypted. If that fails, the old mode stays.
- Deleting the mode file weakens nothing: an `s1:` envelope can only be opened with authentication.
- Default (`StrictLock.settleDefault`, once per installation, before the store key is created): on a fresh
  install with a screen lock and still without `ablage.schluessel`, the app starts strict; there is nothing
  to re-wrap, so no authentication is needed for it. An existing installation keeps its choice
  and gets the offer once as a dialog (`StrictModeOffer`); both answers apply forever
  (`strict_lock_choice`). Without a screen lock no decision is made until there is one.

Without the strict lock the paragraph above applies: the app lock protects the display, the screen lock the data.

**Device lock:** if the screen goes off with a secured screen lock, the app discards
its references to the key of the local stores, the token, the decrypted
guest accesses and the images of shared collections (`LockWipe`) and closes the
SQLCipher database as soon as no operation is running. Everything comes back from the keystore only after unlocking.
Requests during this time fail as without a network and are
retried later instead of going out without a token. Limit: references are discarded, not the
memory itself. Byte arrays with keys are zeroed where the app holds them itself
(`StoreKey`, database key); token and other texts are immutable Java
strings and stay in the heap until garbage collection overwrites it. Whoever reads the
working memory of a locked device can therefore still find them.

**Sign-in:** no token is valid without an end. `never_expires` now only means “lasting until the
maximum lifetime” (server: `TOKEN_MAX_DAYS`, default 90 days; the exchange does not extend), and the
app also signs itself out after 90 days. One week before the end (the shorter of the 90 days
and `hard_expires_at` in `token_info` from `/auth/me`) it asks for a new sign-in; a 401 afterwards
reports “Session expired — please sign in again”. The sign-in date is stored encrypted and bound to the token
(`TokenStore.SIGNED_IN_SECRET`): a deleted or modified date counts as expired.

R8 shrinks and renames. The own keep rules (`app/proguard-rules.pro`)
keep only what is reached via reflection or the framework: for workers
constructor and `doWork()`, and Room's database constructors. The API models
are renamed but never dropped: Retrofit needs the answer's class even where no
code reads its fields. Their serializers are kept by the rule of
kotlinx.serialization, and `tools/apk-check.py` checks on the finished APK that
`contract.SetItem` no longer appears under its name and that every server call
still knows its answer type.

**PDFs in an isolated process:** `PdfRenderer` (pdfium) runs only in
`ui/pdf/PdfRenderService`, a service with `isolatedProcess`: without
permissions, files, token and store key. It gets the descriptor
only read-only (memfd sealed, file `O_RDONLY`) and writes pixels into a
`SharedMemory` whose size the main process sets from its own dimensions;
the main process builds the bitmap itself. Page count and page edges from the
renderer count as foreign and are limited (`PdfPage.kt`). Instructions
come from third parties in content; a pdfium vulnerability would thus only hit the empty
render process and would not reach back across a bitmap parcel.

**TOTP secret to the authenticator app:** always via the system chooser
(`openWithSelection`), only `otpauth://totp|hotp`. A foreign app receives the
secret only if you choose it there.
