# Sicherheitsabläufe im Überblick

*Deutsch · [English](security-flows.md)*

Vier Abläufe, an denen ein Zugang entsteht, als Diagramm. Jeder Schritt nennt die Datei, in der er
steht (Pfade unter `Web-App/` bzw. `Android-App/`). Bedrohungsmodell, Grenzen und Restrisiken:
[`SECURITY-DESIGN.md`](SECURITY-DESIGN.md). Stand: 16.12.2026.

## 1. Anmeldung im Browser (Passwort, TOTP, Passkey)

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant S as Server
    participant DB as PostgreSQL
    B->>S: POST /api/v2/auth/login {username, password}
    S->>DB: loginAllowed(): Sperre je Adresse, je Adresse+Name, je Konto (bekannter Browser: Geräte-Cookie)
    alt gesperrt
        S-->>B: 429 too_many_failed_attempts
    end
    S->>S: Passwort gegen argon2id (auch für unbekannte Namen, gleiche Zeit)
    alt zweiter Faktor an, unbekannter Name oder Tagesgrenze
        S-->>B: 401 second_factor_required (+ passkey: true)
        B->>S: POST /api/v2/auth/login {…, code} oder {…, passkey}
        S->>S: checkSecondFactor(): TOTP oder Passkey dieses Kontos
    end
    S->>DB: loginSucceeded(): dieser Browser (Geräte-Cookie) gilt 30 Tage als bekannt
    S->>S: session.regenerate() (neue Sitzungs-ID), Sitzungsversion
    S-->>B: Set-Cookie Sitzung (httpOnly, SameSite=Strict, Secure hinter TLS)
    Note over B,S: Passkey allein: POST /auth/passkey/login/options,<br/>dann /auth/passkey/login → dieselbe Sitzung
```

- Route und Antwort: `routes/auth.ts` (`postAuthLogin`, `postAuthPasskeyLogin`, `signedInResponses`).
- Prüfung: `src/account/login/loginCheck.ts` (`checkCredentials`, `askForCode`, `checkSecondFactor`).
- Drosseln und Tagesgrenze: `src/account/credentials/loginLimiter.ts` (`loginAllowed`, `loginFailed`, `_dayKey`).
- Sitzung: `src/account/http/login.ts` (`establishSession`, `saveNewSession`).
- Ein reines Passwort ergibt für die App nur ein Token mit Scope `app` (`postAuthLogin`).

## 2. Kopplung der Android-App per QR-Code und Zertifikats-Pin

```mermaid
sequenceDiagram
    autonumber
    participant W as Browser (angemeldet)
    participant S as Server
    participant A as Android-App
    W->>S: POST /api/v2/auth/qr-token (nur Sitzung, mit Step-up)
    S-->>W: {token: "bim:<nonce>", url, fp, leaf} (5 min)
    W->>A: QR-Code (abfotografiert)
    A->>A: fp = SPKI-SHA-256 der internen CA, leaf = Serverschlüssel
    A->>S: TLS-Verbindung: Kette muss fp tragen, Blatt = leaf
    Note over A,S: Abweichung → CODE_MISMATCH, Abbruch.<br/>Treffer → fp wird fester Pin.
    A->>S: POST /api/v2/auth/qr-login {token, label}
    S-->>A: {pickup, code (6 Ziffern)}
    A->>A: zeigt den Bestätigungscode
    W->>S: GET /auth/qr-pairing/:id, Inhaber tippt den Code ein
    W->>S: POST /auth/qr-pairing/:id/confirm {code}
    A->>S: POST /auth/qr-login/collect {pickup} (fragt alle paar Sekunden)
    S-->>A: {token, key_nonce} – Token Scope app, Sitzung keine
```

- Server: `routes/auth/qr.ts`, `src/account/deviceAuth/qrPairing.ts` (nur SHA-256 von Nonce, Abholwert
  und Code in der Datenbank; drei Fehlversuche), `src/account/login/loginFlow.ts` (`fp`, `leaf` nur über TLS),
  `src/infra/tlsRoot.ts` (`fp` = SPKI-SHA-256, Base64).
- App: `feature-login/…/login/ui/QrLogin.kt` (Format, `fp`/`leaf` nur mit `https://`),
  `core-security/…/security/PinTrust.kt` (`checkCodeLeaf`, `chainMatchesPin`, `carriesPin`),
  `core-security/…/security/CertificateCode.kt`.
- Ein Pin auf einer privaten Wurzel prüft keine Sperrlisten (`isRevocationEnabled = false` in
  `chainMatchesPin`); siehe SECURITY-DESIGN.md, „Android: resilience“.

## 3. Geräte-Token und signierte Anfragen

```mermaid
sequenceDiagram
    autonumber
    participant A as Android-App
    participant K as Keystore (TEE)
    participant S as Server
    A->>S: POST /api/v2/auth/bind-nonce
    S-->>A: nonce (Zeit, Zufall, HMAC; 10 min, kein Zustand)
    A->>K: Anfrageschlüssel EC P-256 erzeugen,<br/>Attestation-Challenge = nonce
    K-->>A: Zertifikatskette (Key Attestation)
    A->>S: POST /api/v2/auth/login {…, request_key: {chain}}
    S->>S: Passwort/Faktor, neue Token-Familie;<br/>attestedKey(): Google-Wurzel, Paket, Signaturzertifikat, Widerrufsliste,<br/>Challenge = gültige bind-nonce; Schlüssel an die Familie
    S-->>A: token, request_key_bound: true
    Note over A,S: Ohne Bindung (ältere App, Kette hält nicht): wie bisher<br/>POST /device/key/nonce, dann /device/key {purpose: request} ≤ 10 min
    loop jede Anfrage mit Bearer-Token
        A->>K: signiere "BrickInventory-Request/2", Methode, Ziel, ts, nonce,<br/>SHA-256(Körper), SHA-256(Token), Content-Type
        A->>S: Authorization: Bearer …, X-Request-Proof: v=2;ts;nonce;body;sig
        S->>S: Signatur, ±120 s, Nonce nur einmal, Körper-Digest
    end
    A->>S: POST /api/v2/auth/rotate-token (ebenfalls signiert)
    S-->>A: neues Token; altes höchstens 5 min gültig
```

- Prüfung: `src/devices/requestProof.ts` (`checkRequestProof`, `proofMessage`, `depositRequestKey`),
  Kopfzeile lesen: `src/account/http/requestProof.ts`, Körper: `src/http/bodyDigest.ts`.
- Nonce und Frist: `src/devices/deviceChallenge.ts` (`newNonce`, `KEY_DEADLINE_S`), Routen
  `routes/api/device.ts`; Tausch `routes/auth.ts` (`postAuthRotateToken`),
  `src/account/deviceAuth/deviceToken.ts` (`rotateToken`, `OVERLAP_MS`).
- App: `core-security/…/security/RequestKey.kt` (ohne Entsperr-Bedingung, damit Hintergrundarbeit
  signiert), `core-network/…/network/util/RequestProof.kt`.
- Bindung in der Anmeldung: `bindNonce`/`bindAtSignIn` in `src/devices/requestProof.ts`, aufgerufen in
  `signedInResponses()` (`routes/auth.ts`); App: `RequestBindingImpl.chainForSignIn()` (core-data-remote),
  `AccountRepositoryImpl.login()`.
- Version 3 fügt als letzte Zeile die Herkunft des Servers an; die App nutzt sie, wenn `GET /auth/me` genau
  die Adresse ankündigt, mit der sie verbunden ist (`proofOrigin()`, `token_info.request_proof_origin`).
  App: `ProofOrigin` (`RequestProof.kt`), gefüllt von `AccountRepositoryImpl.getMe()`; eine Freigabe bleibt bei Version 2.
- Eine Familie ohne Schlüssel bleibt unsigniert gültig, bis `REQUEST_PROOF_REQUIRED_FROM` greift
  (ohne Wert ab 2027-02-01 in jedem Betrieb ausser `NODE_ENV=test`, abschaltbar mit `off`; im Browser angelegte Tokens enden ohnehin nach `WEB_TOKEN_MAX_DAYS`, Vorgabe 30 Tage); die Verwaltung zählt sie
  (`GET /api/v2/admin/request-binding`).

## 4. Freigabe-Link, Mail-Code und Gastsitzung

```mermaid
sequenceDiagram
    autonumber
    participant O as Inhaber
    participant S as Server
    participant M as Mail
    participant G as Gast (Browser oder App)
    O->>S: POST /api/v2/shares {Empfänger, Ansichten, Dauer} (mit Step-up)
    S->>S: Token zufällig, gespeichert nur als Hash
    S->>M: Link …/share#t=<token>[&fp=…] (Token im Fragment)
    M->>G: Einladung
    G->>S: POST /api/v2/share/open {token}
    S->>M: 8-stelliger Code an die Adresse der Freigabe (15 min)
    Note over S: Antwort immer {sent: true}, auch für unbekannte Token
    G->>S: POST /api/v2/share/confirm {token, code} (höchstens 5 Versuche)
    S->>S: Gastsitzung: Geheimnis zufällig, gespeichert nur als Hash
    S-->>G: Web: Cookie __Host-bim.share (verschlüsselt, httpOnly, Strict)<br/>App: guest_token für Authorization: Share …
    loop jede Leseanfrage
        G->>S: GET /api/v2/share/…
        S->>S: guestSession(): Leerlauf 30 Tage, Widerruf/Ablauf → 410, Ansicht erlaubt?, Budget
        S->>S: Abfrage unter prove_share() der Datenbank
    end
```

- Inhaber: `routes/api/shares.ts`, `src/shares/owner.ts` (`shareLink`, `sendInvite`).
- Gast: `routes/api/shareGuest.ts`, `src/shares/guest.ts` (`openShare`, `confirmShare`, `guestSession`),
  Fristen in `src/shares/rules.ts` (`CODE_TTL_MS`, `CODE_ATTEMPTS`, `SESSION_IDLE_MS`).
- Kante: `src/shares/http/guestGuard.ts` (Cookie mit `encryptCookie`, `Authorization: Share`,
  `asWebRequest` mit der Gastquelle statt eines Kontos).
