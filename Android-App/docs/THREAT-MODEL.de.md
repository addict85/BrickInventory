# Bedrohungsmodell der Android-App (MASVS-L2)

*Deutsch · [English](THREAT-MODEL.md)*

Je Zeile ein Angreifer, das Asset, die Massnahme und der Test, der sie prüft. Pfade relativ zu `Android-App/`;
Gerätetests laufen in `android.yml` (Jobs `device-tests` auf API 34, `device-matrix` auf API 30 und 36).

| MASVS | Angreifer | Asset | Massnahme | Test |
|---|---|---|---|---|
| NETWORK-1 | Angreifer im Netz (WLAN, Router) | Token, Daten | Nur TLS, AEAD-Suiten mit Forward Secrecy, kein Klartext ausser Debug | `core-data/src/test/java/ch/brickinventoryapp/data/NetworkSecurityTest.kt` |
| NETWORK-2 | CA mit kurzer DNS-Kontrolle über die Domain | Token | Root-Pin plus Blatt-Pin; neuer Schlüssel fragt, ausser er war angekündigt | `core-security/src/test/java/ch/brickinventoryapp/security/TrustDecisionTableTest.kt` |
| NETWORK-2 | Wer kurz das DNS kontrolliert und eine Ankündigung fälschen will | Blatt-Pin | Ankündigung (`X-Tls-Next-Spki`) zählt nur über eine Verbindung mit dem gepinnten Blatt | `core-security/src/test/java/ch/brickinventoryapp/security/NextLeafAnnouncementTest.kt` |
| NETWORK-2 | Stelle dazwischen, die den Nachweis des Servers weiterreicht, wiederholt oder ändert | Pins, Token | Der Nachweis bindet Zufallswert, Adresse und den eigenen Schlüssel des Servers unter dem Token-Hash; ein anderer Schlüssel lässt sich nicht bestätigen | `core-security/src/test/java/ch/brickinventoryapp/security/ServerProofTest.kt`, `core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/ServerProofClientTest.kt` |
| NETWORK-2 | Eigene CA, abgefangene Kette | Token | PKIX bis zum Pin, EKU `serverAuth` | `core-security/src/test/java/ch/brickinventoryapp/security/CertificatePinTest.kt` |
| NETWORK-2 | Nutzerinstallierte CA (MDM, Schadsoftware) | Token | Nutzer-CAs nur auf ausdrücklichen Schalter, nur für den eigenen Server | `app/src/test/java/ch/brickinventoryapp/app/UserCaConfirmationTest.kt` |
| NETWORK-2 | Gefälschter QR-Code | Pin | Code-Blatt muss exakt passen; fremde Wurzel nur nach Abtippen | `core-security/src/test/java/ch/brickinventoryapp/security/ForeignPinTest.kt`, `core-security/src/test/java/ch/brickinventoryapp/security/CertificateCodeTest.kt` |
| STORAGE-1 | Dieb mit gesperrtem Gerät | Token, Bestand | Keystore-Schlüssel nur entsperrt (`setUnlockedDeviceRequired`) | `core-security/src/androidTest/java/ch/brickinventoryapp/security/KeystoreOnTheDeviceTest.kt` |
| STORAGE-1 | Dieb mit Gerät ohne Displaysperre | Bestand, Einkaufspreise | App-PIN umhüllt den Ablage-Schlüssel (PBKDF2), Wartezeit, Löschen nach 10 Fehlversuchen | `core-security/src/test/java/ch/brickinventoryapp/security/AppPinTest.kt`, `core-ui-shell/src/test/java/ch/brickinventoryapp/uishell/auth/AppPinScreensTest.kt` |
| STORAGE-1 | Dieb mit Gerät ohne Displaysperre | Token | Ausweichschlüssel ohne Entsperrbedingung, Neuverschlüsselung sobald eine Sperre da ist | `core-security/src/test/java/ch/brickinventoryapp/security/KeystoreWithoutScreenLockTest.kt`, `core-security/src/test/java/ch/brickinventoryapp/security/RekeyAfterScreenLockTest.kt` |
| STORAGE-1 | Wer die Datei-Ablage ausliest (Root, Backup) | Bestand | SQLCipher mit abgeleitetem Schlüssel, kein Backup | `core-offline/src/androidTest/java/ch/brickinventoryapp/offline/EncryptedStockOnTheDeviceTest.kt` |
| STORAGE-1 | Wer nach der Gerätesperre an den Speicher kommt | Bestand im RAM | Datenbank und Schlüssel schliessen bei Sperre | `core-offline/src/androidTest/java/ch/brickinventoryapp/offline/StockLockOnTheDeviceTest.kt`, `core-security/src/test/java/ch/brickinventoryapp/security/LockWipeTest.kt` |
| STORAGE-1 | Wer kurz das entsperrte Gerät hat | Bestand | Strenge Sperre: Ablage-Schlüssel hinter frischer Authentisierung | `core-security/src/test/java/ch/brickinventoryapp/security/StrictLockTest.kt` |
| STORAGE-1 | Wer Dateien vertauscht oder umbenennt | Ablagedateien | AES-GCM mit Zweck und Dateiname als AAD | `core-security/src/test/java/ch/brickinventoryapp/security/EncryptedFileFormatTest.kt` |
| STORAGE-1 | Wer Pins oder Schalter in die Vertrauensdatei schreibt | Pins, Nutzer-CA-Schalter | Siegel über alle Einträge, verschlüsselte Namen | `core-security/src/test/java/ch/brickinventoryapp/security/TrustCipherTest.kt` |
| STORAGE-1 | Ausgang offline auf dem Gerät | Unversandte Änderungen | Ausgang im verschlüsselten Bestand, echte Sockets | `core-data-sync/src/androidTest/java/ch/brickinventoryapp/datasync/OutboxOnTheDeviceTest.kt` |
| STORAGE-2 | Andere Apps über Zwischenablage | Schlüssel, Codes | Geheimnisse nur ab API 33 kopierbar, als sensibel markiert, nach einer Minute entfernt | `core-auth/src/test/java/ch/brickinventoryapp/auth/SecretClipboardTest.kt` |
| STORAGE-2 | Andere Apps über «Teilen» | Wiederherstellungscodes | Datei über SAF zuerst, Teilen nur ohne Dokumentanbieter; Codes verlassen den State nach dem Speichern | `feature-account/src/test/java/ch/brickinventoryapp/account/RecoveryCodesExportTest.kt` |
| STORAGE-2 | Andere Apps über App-Links | Freigabe-Token | Kein Klartext-Token im Link (`t=`), nur versiegelter Handoff | `core-state/src/test/java/ch/brickinventoryapp/state/ShareLinkTest.kt` |
| CRYPTO-2 | Wer den Heap ausliest | Ablage-Schlüssel | Schlüsselkopien werden genullt | `core-security/src/test/java/ch/brickinventoryapp/security/KeyCopyZeroedTest.kt` |
| AUTH-1 | Wer ein Token kopiert | Konto | Anfragen mit Gerätschlüssel signiert | `core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/RequestKeyBindingTest.kt` |
| AUTH-2 | Gefälschte Passkey-Optionen | Passkey | rpId muss zur Serveradresse passen | `core-security/src/test/java/ch/brickinventoryapp/security/PasskeyOriginTest.kt` |
| AUTH-3 | Abmelden scheitert offline | Token am Server | Aufgeschobene Abmeldung mit Pin des alten Servers | `core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/RedemptionTest.kt` |
| PLATFORM-3 | Bildschirmfoto, Aufnahme, App-Übersicht | Codes, Schlüssel, Einkaufspreise, Sammlungswert | `FLAG_SECURE` über `PrivacyShield` | `feature-finances/src/test/java/ch/brickinventoryapp/finances/FinanceSecureWindowTest.kt`, `feature-collection/src/test/java/ch/brickinventoryapp/collection/SetDetailSecureWindowTest.kt`, `feature-account/src/test/java/ch/brickinventoryapp/account/SecondFactorCardPrivacyTest.kt` |
| PLATFORM-3 | Overlay einer fremden App (Tapjacking) | Bestätigungen | Berührungen bei verdecktem Fenster verworfen | `app/src/test/java/ch/brickinventoryapp/app/DevicesProtectionTest.kt` |
| PLATFORM-3 | Sichtbares Passwort | Passwort | Schutz solange sichtbar | `feature-login/src/test/java/ch/brickinventoryapp/login/LoginProtectionTest.kt` |

Bewusst offen: Der Haushalts-Einladungscode bleibt über «Teilen» an andere Apps übergebbar, weil er das Gerät
einer anderen Person erreichen muss; ein abgegriffener Code allein verbindet niemanden, denn er läuft ab, der erste
Beitritt verbraucht ihn, die annehmende Person sieht, wer einlädt, und bestätigt mit ihrem eigenen Step-up (`SettingsHousehold.kt`, `InviteHandOver`).
