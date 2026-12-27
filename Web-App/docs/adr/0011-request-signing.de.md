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
sobald `API_MIN_APP` 3 erreicht, lehnt der Server sie selbst ab. Mehr: `docs/SECURITY-DESIGN.md`.

## Version 3: die Herkunft des Servers

Die Versionen 1 und 2 sagen nicht, für welchen Server eine Anfrage gedacht ist. Version 3 signiert auch die
Herkunft aus `APP_BASE_URL`. Der Server nimmt sie aus der eigenen Einstellung und nicht aus der Anfrage: Hinter
einem Proxy kann `Host` alles sein, und ein Rechner, der Anfragen weiterreicht, schickte seine eigene.

Sie ist ein Angebot, keine Pflicht, weil eine App den Server zu Recht unter einer Adresse erreichen kann, die
dieser nicht kennt (LAN-Adresse, zweiter Name, kein `APP_BASE_URL`). Der Server kündigt einer angemeldeten App
seine Herkunft an (`token_info.request_proof_origin`), und die App signiert Version 3 nur, solange sie der eigenen
Adresse gleicht. Nach `request_proof_invalid` kehrt sie zu Version 2 zurück; ein geändertes `APP_BASE_URL` sperrt
so niemanden aus.

**Restrisiko:** Solange Version 2 gilt, kann ein Rechner dazwischen die Ankündigung zurückhalten und Version 2
weiterreichen. Version 3 schützt einen weitergereichten Beweis erst, wenn der Server die älteren Versionen
ablehnt, und dafür braucht es eine Antwort für die genannten Adressen. Bis dahin hält der gepinnte
Serverschlüssel einen solchen Rechner fern.
