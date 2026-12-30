# Sicherheitslücken melden

*Deutsch · [English](SECURITY.md)*

Bitte melde eine vermutete Sicherheitslücke **nicht** als öffentliches Issue, sondern
vertraulich über GitHub: im Repository unter **Security → Report a vulnerability**
(„Private vulnerability reporting“).

Hilfreich sind:

- betroffene Komponente (Web-App/Server, Android-App, Betrieb mit Docker/Caddy) und Fassung
  bzw. Commit,
- Schritte zum Nachstellen oder ein Proof of Concept,
- die Auswirkung, wie du sie einschätzt.

**Ablauf:** Eingang bestätigt innerhalb von 7 Tagen; Einschätzung und Plan innerhalb von
30 Tagen. Behoben wird in der nächsten Fassung; danach veröffentlichen wir einen
GitHub-Sicherheitshinweis und nennen dich auf Wunsch. Bitte gib uns bis zur Behebung, höchstens
aber 90 Tage, Zeit, bevor du Details veröffentlichst.

**Unterstützt** werden die aktuelle Minor-Fassung und, drei Monate lang nach dem Erscheinen
ihrer Nachfolgerin, die vorige Minor-Fassung mit Sicherheitskorrekturen (Einzelheiten in
[`SUPPORT.md`](SUPPORT.md)). Android-App: die neueste Fassung im Play Store; APKs an älteren
GitHub-Releases werden nicht mehr aktualisiert.

**Im Rahmen:** alles in diesem Repository. **Nicht im Rahmen:** Lücken in Diensten Dritter
(Rebrickable, BrickLink, Brick Owl, Brickset, LEGO), Angriffe, die vollen Zugriff auf den Server oder ein
entsperrtes Gerät voraussetzen, und Funde automatischer Scanner ohne nachgewiesene Auswirkung.

Das Bedrohungsmodell, die Schutzmassnahmen und die bewusst getragenen Restrisiken stehen in
[`docs/SICHERHEIT.md`](docs/SICHERHEIT.md); was dort als Restrisiko steht, ist bekannt. Dazu gehören
die Ausnahme bekannter Adressen von der Sperre je Adresse (Sperre je Name und Tagesgrenze gelten
weiter), die fehlende Sperrlistenprüfung der Android-App unter einem privaten Zertifikats-Pin und
dass die App-Sperre ohne „strenge Sperre“ nur die Oberfläche verdeckt (die Datenschlüssel hängen
dann an der Gerätesperre; neu installiert mit Displaysperre ist die strenge Sperre an).
Die Abläufe von Anmeldung, Kopplung, signierten Anfragen und Freigaben zeigt
[`docs/security-flows.md`](docs/security-flows.de.md).


<a id="personenbezogene-daten"></a>
## Personenbezogene Daten in der Datenbank

Die Web-App verschlüsselt diese Felder selbst, bevor sie in PostgreSQL landen (AES-256-GCM mit
dem Datenschlüssel `DATA_KEY`/`DATA_KEY_FILE`; Kontext aus Zweck, Konto und Zeile, ein Wert lässt
sich also nicht in eine andere Zeile kopieren):

| Tabelle | Feld | Suche/Eindeutigkeit |
|---|---|---|
| `users` | `email`, `new_email`, `email_revert_to` | HMAC der normalisierten Adresse (klein, ohne Leerraum) in `*_search`; eindeutig über `users_email_search` |
| `users` | `first_name`, `last_name` | – |
| `shares` | `email`, `invitee_name`, `owner_name` (Gast einer Freigabe) | – |
| `second_factor`, `vouchers`, `global_settings`, `idempotency` | TOTP-Geheimnis, Gutscheinnummer und PIN, Mail-Passwort, gespeicherte Antworten | wie bisher |

Anmeldung, Registrierung, Passwort-Reset und Adresswechsel suchen das Konto über den HMAC, nie
über den Klartext. Die Kopien vor Migrationen (`pre_migration_*`) werden ebenso verschlüsselt.
Werte aus der Zeit davor verschlüsselt der Jobs-Dienst bei jedem Start; ein zurückgespieltes
älteres Backup wird so beim nächsten Start nachgezogen.

**Bewusst im Klartext:**

- `users.username` und `admin_log.target_name`: der Anmeldename. Er wird in SQL gesucht, sortiert
  und auf Eindeutigkeit geprüft (Haushalt, Verwaltung, Protokoll), ist frei gewählt und darf weder
  `@` noch Leerzeichen enthalten, ist also keine Adresse. Wer keinen Klarnamen zeigen will, wählt
  ein Pseudonym.
- Namen von Lagerorten, Geräten, Passkeys und API-Zugängen (`storage_locations.name`,
  `passkeys.name`, `api_tokens.label`, `sign_in_notices.label`): Sie beschreiben Dinge, nicht
  Personen, und werden in SQL sortiert bzw. eindeutig gehalten (`lower(name)`).
- Freitext-Notizen, Lieferanten- oder Preisnotizen gibt es im Schema nicht; Haushaltseinladungen
  speichern nur den Hash des Links, keine Adresse.

**Grenzen:** Der Server hält den Schlüssel; wer den laufenden Server oder Schlüssel und Datenbank
zusammen hat, liest alles. Der HMAC verrät, ob zwei Konten dieselbe Adresse hätten, nicht aber
die Adresse selbst. Während einer Schlüsselrotation sucht die App unter beiden Schlüsseln.

**Empfehlung für den Betrieb:** Datenträger von Datenbank, `data/` und Backups zusätzlich
verschlüsseln (LUKS, verschlüsseltes Volume des Hosters), den Datenschlüssel ausserhalb von `data/`
und getrennt von den Backups aufbewahren ([UPGRADE.md](Web-App/docs/ops/UPGRADE.de.md#schluessel-ordner)).
