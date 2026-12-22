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
(Rebrickable, BrickLink, Brickset, LEGO), Angriffe, die vollen Zugriff auf den Server oder ein
entsperrtes Gerät voraussetzen, und Funde automatischer Scanner ohne nachgewiesene Auswirkung.

Das Bedrohungsmodell, die Schutzmassnahmen und die bewusst getragenen Restrisiken stehen in
[`docs/SICHERHEIT.md`](docs/SICHERHEIT.md); was dort als Restrisiko steht, ist bekannt. Dazu gehören
die Ausnahme bekannter Adressen von der Sperre je Adresse (Sperre je Name und Tagesgrenze gelten
weiter), die fehlende Sperrlistenprüfung der Android-App unter einem privaten Zertifikats-Pin und
dass die App-Sperre ohne „strenge Sperre“ nur die Oberfläche verdeckt (die Datenschlüssel hängen
dann an der Gerätesperre; neu installiert mit Displaysperre ist die strenge Sperre an).
Die Abläufe von Anmeldung, Kopplung, signierten Anfragen und Freigaben zeigt
[`docs/security-flows.md`](docs/security-flows.de.md).

