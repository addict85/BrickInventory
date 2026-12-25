# Threat model of the Android app (MASVS-L2)

*[Deutsch](THREAT-MODEL.de.md) · English*

One attacker per row, the asset, the measure and the test that checks it. Paths relative to `Android-App/`;
device tests run in `android.yml` (jobs `device-tests` on API 34, `device-matrix` on API 30 and 36).

| MASVS | Attacker | Asset | Measure | Test |
|---|---|---|---|---|
| NETWORK-1 | Attacker on the network (Wi-Fi, router) | Token, data | TLS only, AEAD suites with forward secrecy, no cleartext except debug | `core-data/src/test/java/ch/brickinventoryapp/data/NetworkSecurityTest.kt` |
| NETWORK-2 | CA with brief DNS control over the domain | Token | Root pin plus leaf pin; a new key asks, unless it was announced | `core-security/src/test/java/ch/brickinventoryapp/security/TrustDecisionTableTest.kt` |
| NETWORK-2 | Whoever briefly controls DNS and wants to forge an announcement | Leaf pin | An announcement (`X-Tls-Next-Spki`) only counts over a connection with the pinned leaf | `core-security/src/test/java/ch/brickinventoryapp/security/NextLeafAnnouncementTest.kt` |
| NETWORK-2 | Machine in between that passes the server's proof on, replays or alters it | Pins, token | The proof binds nonce, address and the server's own key under the token hash; another key cannot be confirmed | `core-security/src/test/java/ch/brickinventoryapp/security/ServerProofTest.kt`, `core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/ServerProofClientTest.kt` |
| NETWORK-2 | Own CA, intercepted chain | Token | PKIX up to the pin, EKU `serverAuth` | `core-security/src/test/java/ch/brickinventoryapp/security/CertificatePinTest.kt` |
| NETWORK-2 | User-installed CA (MDM, malware) | Token | User CAs only on an explicit switch, only for the own server | `app/src/test/java/ch/brickinventoryapp/app/UserCaConfirmationTest.kt` |
| NETWORK-2 | Forged QR code | Pin | The code's leaf must match exactly; a foreign root only after typing it in | `core-security/src/test/java/ch/brickinventoryapp/security/ForeignPinTest.kt`, `core-security/src/test/java/ch/brickinventoryapp/security/CertificateCodeTest.kt` |
| STORAGE-1 | Thief with a locked device | Token, stock | Keystore keys only while unlocked (`setUnlockedDeviceRequired`) | `core-security/src/androidTest/java/ch/brickinventoryapp/security/KeystoreOnTheDeviceTest.kt` |
| STORAGE-1 | Thief with a device without a screen lock | Stock, purchase prices | App PIN wraps the store key (PBKDF2), waiting time, deletion after 10 failed attempts | `core-security/src/test/java/ch/brickinventoryapp/security/AppPinTest.kt`, `core-ui-shell/src/test/java/ch/brickinventoryapp/uishell/auth/AppPinScreensTest.kt` |
| STORAGE-1 | Thief with a device without a screen lock | Token | Fallback key without an unlock condition, re-encryption as soon as a lock exists | `core-security/src/test/java/ch/brickinventoryapp/security/KeystoreWithoutScreenLockTest.kt`, `core-security/src/test/java/ch/brickinventoryapp/security/RekeyAfterScreenLockTest.kt` |
| STORAGE-1 | Whoever reads out the file store (root, backup) | Stock | SQLCipher with a derived key, no backup | `core-offline/src/androidTest/java/ch/brickinventoryapp/offline/EncryptedStockOnTheDeviceTest.kt` |
| STORAGE-1 | Whoever reaches the memory after the device locks | Stock in RAM | Database and keys close on lock | `core-offline/src/androidTest/java/ch/brickinventoryapp/offline/StockLockOnTheDeviceTest.kt`, `core-security/src/test/java/ch/brickinventoryapp/security/LockWipeTest.kt` |
| STORAGE-1 | Whoever briefly has the unlocked device | Stock | Strict lock: store key behind a fresh authentication | `core-security/src/test/java/ch/brickinventoryapp/security/StrictLockTest.kt` |
| STORAGE-1 | Whoever swaps or renames files | Store files | AES-GCM with purpose and file name as AAD | `core-security/src/test/java/ch/brickinventoryapp/security/EncryptedFileFormatTest.kt` |
| STORAGE-1 | Whoever writes pins or switches into the trust file | Pins, user CA switch | Seal over all entries, encrypted names | `core-security/src/test/java/ch/brickinventoryapp/security/TrustCipherTest.kt` |
| STORAGE-1 | Outbox offline on the device | Unsent changes | Outbox in the encrypted stock, real sockets | `core-data-sync/src/androidTest/java/ch/brickinventoryapp/datasync/OutboxOnTheDeviceTest.kt` |
| STORAGE-2 | Other apps via the clipboard | Keys, codes | Secrets copyable only from API 33, marked as sensitive, removed after one minute | `core-auth/src/test/java/ch/brickinventoryapp/auth/SecretClipboardTest.kt` |
| STORAGE-2 | Other apps via “Share” | Recovery codes | File via SAF first, sharing only without a document provider; codes leave the state after saving | `feature-account/src/test/java/ch/brickinventoryapp/account/RecoveryCodesExportTest.kt` |
| STORAGE-2 | Other apps via app links | Share token | No plaintext token in the link (`t=`), only a sealed handoff | `core-state/src/test/java/ch/brickinventoryapp/state/ShareLinkTest.kt` |
| CRYPTO-2 | Whoever reads the heap | Store key | Key copies are zeroed | `core-security/src/test/java/ch/brickinventoryapp/security/KeyCopyZeroedTest.kt` |
| AUTH-1 | Whoever copies a token | Account | Requests signed with the device key | `core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/RequestKeyBindingTest.kt` |
| AUTH-2 | Forged passkey options | Passkey | rpId must match the server address | `core-security/src/test/java/ch/brickinventoryapp/security/PasskeyOriginTest.kt` |
| AUTH-3 | Sign-out fails offline | Token on the server | Deferred sign-out with the pin of the old server | `core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/RedemptionTest.kt` |
| PLATFORM-3 | Screenshot, recording, app overview | Codes, keys, purchase prices, collection value | `FLAG_SECURE` via `PrivacyShield` | `feature-finances/src/test/java/ch/brickinventoryapp/finances/FinanceSecureWindowTest.kt`, `feature-collection/src/test/java/ch/brickinventoryapp/collection/SetDetailSecureWindowTest.kt`, `feature-account/src/test/java/ch/brickinventoryapp/account/SecondFactorCardPrivacyTest.kt` |
| PLATFORM-3 | Overlay of a foreign app (tapjacking) | Confirmations | Touches discarded while the window is obscured | `app/src/test/java/ch/brickinventoryapp/app/DevicesProtectionTest.kt` |
| PLATFORM-3 | Visible password | Password | Protection while visible | `feature-login/src/test/java/ch/brickinventoryapp/login/LoginProtectionTest.kt` |

Deliberately open: the household invitation code can still be handed to other apps via “Share”, because it has
to reach another person's device; a captured code alone connects nobody, because it expires, the first
join uses it up, the accepting person sees who is inviting, and confirms with their own step-up (`SettingsHousehold.kt`, `InviteHandOver`).
