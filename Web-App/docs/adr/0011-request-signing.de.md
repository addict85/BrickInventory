# ADR 0011: Gerätegebundene Tokens mit signierten Anfragen

*Deutsch · [English](0011-request-signing.md)*

**Stand:** angenommen. **Bereich:** `src/devices` (`requestProof.ts`, `deviceKey.ts`),
`src/account/deviceAuth`, Android `core-security`.

## Entscheid

Die App meldet sich mit einem Bearer-Token an, das an einen Schlüssel im Keystore (TEE) gebunden ist.
Jede Anfrage trägt einen Nachweis nach dem Vorbild von DPoP (RFC 9449): Zeit, Nonce, Hash des Rumpfs,
ab Version 2 auch Content-Type, signiert mit ECDSA. Der Server prüft Schlüssel, Zeitfenster
(120 s) und Nonce, bevor das Token gilt. Bei der Registrierung belegt eine Schlüsselbestätigung
(Key Attestation), dass der Schlüssel im Gerät erzeugt wurde.

## Gründe

- Ein kopiertes Token (Sicherung, Proxy-Log, Gerätedatei) öffnet ohne den Keystore nichts.
- Der Schlüssel ist nicht an die Displaysperre gebunden: Hintergrundsynchronisation signiert auch bei
  gesperrtem Gerät.
- mTLS wäre gleich stark, scheitert aber an Proxys vor dem Server und am Selbsthosting ohne eigene CA.

## Folgen

Version 1 (ohne Content-Type) bleibt bis `request-proof-v1` in `compat.json` (Sunset 2027-12-31);
sobald `API_MIN_APP` 3 erreicht, lehnt der Server sie selbst ab. Mehr: `docs/SICHERHEIT.md`.
