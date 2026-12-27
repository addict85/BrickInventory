# Sicherheit der Web-App

*Deutsch · [English](SECURITY-DESIGN.md)*

Kurzes Bedrohungsmodell für `Web-App/`. Pfade sind relativ zu `Web-App/`,
Tests liegen unter `Web-App/test/`. Die Begründungen stehen im Code und in
den Commits, nicht hier.

## Werte

| Wert | Wo |
|---|---|
| Konten, Passwort-Hashes (argon2id, alte noch bcrypt), Sitzungen, API-Tokens (gehasht), Passkeys (öffentliche Schlüssel) | PostgreSQL |
| Interne CA (Wurzel und Schlüssel), TLS-Zertifikate | `caddy/data/` (nur root) |
| Sammlung, Kaufpreise, Finanzen je Konto und Haushalt | PostgreSQL |
| Geheimnisse: Gutschein-PIN, TOTP, API-Schlüssel, SMTP-Passwort | PostgreSQL, AES-256-GCM |
| Gutschein-PDFs (Kartennummer, PIN) | `data/vouchers/<konto>/`, AES-256-GCM |
| Eigene Anleitungen | `data/uploads/<konto>/` |
| Gemeinsamer Bildcache, geteilte Anleitungen | `data/images/`, `data/instructions/` |
| Datenschlüssel | `keys/data-key` (Ordner `DATA_KEY_DIR`, 0400, für app und jobs nur lesend), Docker-Secret `data_key` oder `DATA_KEY` |
| Kontingent bei Rebrickable, Brickset, BrickLink | Server-Schlüssel |
| Freigaben: Token, Codes, Gastsitzungen (nur SHA-256), eingeladene Adressen, Zugriffsprotokoll | PostgreSQL |

## Angreifer

1. **Im LAN** — liest und verändert den Verkehr (auch als Mann in der
   Mitte), kann Kopfzeilen frei setzen, steht vielleicht im selben Docker-Netz.
2. **Aus dem Internet** — hinter dem Reverse-Proxy; rät Passwörter, lockt
   angemeldete Nutzer auf fremde Seiten (CSRF).
3. **Ein anderes Konto** — angemeldet, versucht fremde Daten zu lesen oder
   gemeinsame Daten (Bildcache, Katalog, Anleitungen) zu verändern.
4. **Böswilliger Upload** — PDF/Bild mit falschem Typ, Entpackbombe,
   Pfadteile im Namen.
5. **Gast einer Freigabe** — ohne Konto, mit Link und Code; versucht mehr zu sehen als
   freigegeben oder etwas zu ändern. Ebenso, wer einen weitergeleiteten Link findet.
6. **Code im App-Prozess** — eine Lücke in einer Abhängigkeit oder im eigenen Code führt Code
   im Container `app` oder `jobs` aus. Er hat alles, was der Prozess hat, auch den Datenschlüssel
   (siehe „Bekannte Restrisiken“); begrenzt wird er von den Datenbankrollen und der Härtung der
   Container.

**Was der Zeilenschutz leistet und was nicht.** Die Zeilenregeln folgen dem
Konto, das die Datenbank selbst nachgewiesen hat (Migration 0150). Eine Anfrage
legt in jeder Transaktion ihre Sitzungs-ID oder ihr Token im Klartext vor
(`prove_account()`, gebundener Parameter, nie im Protokoll); die Funktion der
Eigentümerin prüft es wie die App (SHA-256 gegen `user_sessions` bzw.
`api_tokens`, Ablauf, Sitzungsversion, aktives Konto) und legt das Konto in einer
temporären Tabelle der Eigentümerin ab, die mit dem COMMIT leer wird.
`row_security_account()` liest nur diese; `set_config('app.account', …)` öffnet
nichts mehr. Die Laufzeitrolle `brickinventory_app` kann die Tabelle weder
beschreiben noch eine gleichnamige vorher anlegen (kein `TEMPORARY`); eine fremde
gleichnamige Tabelle gilt ohnehin als kein Nachweis. Aufträge handeln ohne
Geheimnis: `assert_account()` darf nur die Jobs-Rolle `brickinventory_jobs`
ausführen, die nur der Dienst `jobs` hat. Vor dem COMMIT prüft die
Datenbankschicht, dass das nachgewiesene Konto noch das des Aufrufrahmens ist
(`assert_context_unchanged()` über `CONTEXT_CHECK`, `db/transaction.ts`); eine Sitzung, die mitten in der Anfrage
endet, bricht sie mit 401 ab. Kosten: rund 0,1–0,2 ms je Transaktion mit Konto
(gemessen im Commit dieser Änderung) — `account-proof-db`, `rls-context-guard-db`.

Eingeschleustes SQL kann damit kein anderes Konto mehr wählen: Es bräuchte den
Klartext einer gültigen Sitzung oder eines Tokens, und die Laufzeitrolle liest
weder Sitzungen noch Tokens (gespeichert sind ohnehin nur Hashes). Was der
Zeilenschutz weiterhin nicht leistet: Innerhalb des nachgewiesenen Kontos und
seines Haushalts entscheiden die Filter der Abfrage (`scopeIds()`), und Tabellen
ohne Zeilenschutz schützen die Rollenrechte: Die Laufzeitrolle liest weder
Passwort-Hashes noch Sitzungen (0115), keine Adressen und Links in `users`
(0121) und schreibt weder Passwort noch Verwalterrecht (0117). In `users` sieht
sie nur das eigene Konto und den Haushalt, in `account_links` nur Verknüpfungen
mit dem eigenen Konto (0121) — `accounts-rows-protection-db`. Gebundene
Parameter (kein SQL aus Zeichenketten der Eingabe) bleiben die erste Wehr.

**Zwei Systemrollen, keine mit `BYPASSRLS`.** Arbeit über Konten hinweg läuft im Dienst `jobs`
als `brickinventory_system_jobs` (Aufträge, Umschlüsselung, Aufräumen, fällige Übernahmen), im
Web-Prozess als `brickinventory_system_web`. Die Jobs-Systemrolle hat die Tabellenrechte der alten
Systemrolle, öffnet fremde Zeilen aber nur über eine benannte Policy `system_jobs` je Tabelle in
`jobs_tables` (`postgres/app-role.sql`) und auf den Kopien vor Migrationen. Die Challenges der
Anmeldung (`webauthn_challenges`, `step_up_*`, `device_nonces`), `user_sessions` und jede neue
Tabelle bleiben ihr zu: Der Dienst liest fremde CSV-, PDF- und Bilddateien, und eine Lücke dort soll
nicht jede Zeile erreichen. Ein Jobs-Prozess, dessen Systemrolle den Zeilenschutz aufhebt, startet im
Betrieb nicht (`checkJobsSystemRole()`, Ausnahme `DB_ALLOW_JOBS_SYSTEM_BYPASS=1`) —
`system-role-jobs-db`. `brickinventory_system` (`BYPASSRLS`) legt `db-roles` weiter an, für
Reparaturen mit `psql`; kein Dienst kennt ihr Passwort. `web_tables` in `postgres/app-role.sql` gibt der Web-Systemrolle **keine Tabelle mit
Zeilenschutz** (0221–0225; `app-role.sh` bricht ab, wenn eine dort steht) und keine Policy, nur
- volle Zeilenrechte auf `global_settings` und `rate_limit_attempts`, `admin_log` und `app_logs` nur lesen und
  anfügen (0293 auch für die Laufzeitrolle, die `schema_migrations` nur liest);
- volle Zeilenrechte auf Tabellen ohne Kontobezug (Katalog, Preis- und Bildspeicher,
  Laufzustand), die auch die Laufzeitrolle hat;
- Funktionen der Eigentümerin (`SECURITY DEFINER`, fester `search_path`), je Aufruf ein Konto,
  ein Name, ein Link-, Token- oder Challenge-Hash, eine Token-Familie oder ein Auftrag, und nur die
  Spalten, die der Aufrufer braucht:
  - **Konten (0221)** `sys_account_*`: Anmeldung (Hash zu genau einem Namen, nie eine Liste),
    Adresswechsel und Registrierung je Link-Hash, Passwort-Reset, Sitzungsversion; das erste
    Konto nur in eine leere Installation (`sys_account_create_first_admin`);
  - **Tokens und QR-Kopplung (0222)** `sys_token_*`, `sys_qr_*`, der Tausch als ganze Funktion
    (`sys_token_swap`) unter der Zeilensperre des alten Tokens;
  - **Passkeys, Challenges, Geräte- und Anfrageschlüssel (0223)**;
  - **Haushalt und Kontoeinstellungen (0224)**: von einem fremden Konto nur Sprache und Währung
    (`sys_account_setting`), eine Verknüpfung nur mit der Einladung, die das Unterkonto gerade
    eingelöst hat (`sys_household_link`);
  - **Aufträge und Zähler der Verwaltung (0225)**: einstellen, planen, zählen, Liste ohne Nutzlast
    und ohne Konto; aus dem Bestand nur Zahlen und Nummern (`sys_held_*`);
  - von früher `accounts_with_set()`, `delete_account_from_backups()`, `confirm_known_device()`
    (0151), die **Anmeldefunktionen von 0171** und die **Gastfunktionen der Freigaben von 0220**.

**Listen über Konten nur für nachgewiesene Verwalter.** Kontoliste, Verwaltungsprotokoll,
angekündigte Übernahmen und die Schreibwege der Verwaltung (Konto anlegen, Rolle, Sperre,
fremdes Konto löschen, Übernahme ankündigen, Auftrag abbrechen, wiederholen, leeren) prüfen in der
Datenbank selbst, dass das Geheimnis der Anfrage (Sitzungs-ID oder Token, `requestSecret()`) einem
aktiven Verwalter gehört (`admin_proven()`, dieselbe Suche wie `prove_account`). Eine Rolle, die
`users` ohnehin liest (Jobs-Systemrolle, Systemrolle, Eigentümerin), braucht den Nachweis nicht:
fällige Übernahmen laufen im Dienst `jobs`. Die Jobs- und die Systemrolle erhalten die
`sys_*`-Funktionen ebenfalls, weil sie dieselben Tabellen ohnehin erreichen; die Laufzeitrollen
nicht — `system-role-web-db`.

Was die Web-Systemrolle so nicht mehr kann: eine Abfrage über alle Passwort-Hashes, Token-Hashes,
Reset- und Bestätigungslinks oder Aufträge mit Nutzlast. Was bleibt (ehrlich): Die Funktionen
nehmen ein Konto je Aufruf; wer Code im Web-Prozess ausführt, kann Konto für Konto Namen lesen
und je Name den Passwort-Hash der Anmeldung holen (argon2 läuft in der App), Konto für Konto
Tokens anlegen (laut: `sign_in_notices`, 0151) oder Passwörter setzen. Aufräumarbeiten, die alle
Zeilen einer Tabelle betreffen (abgelaufene Tokens, fällige Übernahmen, Anmeldemeldungen), haben
keine Funktion für den Web-Prozess und laufen nur im Dienst `jobs`.

**Sitzungen und zweiter Faktor nur über Funktionen (0171).** Auf
`user_sessions`, `second_factor` und `second_factor_codes` hat die
Web-Systemrolle kein Tabellenrecht mehr; `user_sessions` erreicht auch
`brickinventory_system` nur noch so. Der Sitzungsspeicher
(`src/account/session/functionStore.ts`, statt connect-pg-simple) ruft
`session_read/write/extend/remove/prune()` je mit dem SHA-256 einer Sitzungs-ID;
die Sitzungen eines Kontos (Liste, Abmelden, Obergrenze, Versionswechsel) gehen
über `account_sessions*()`, der zweite Faktor vor der Anmeldung über
`factor_active/secret/consume_step/consume_code/remove()` und
`factors_active()` (Verwaltung) — jeweils ein Hash oder ein Konto je Aufruf.
Ein `SELECT * FROM user_sessions` oder ein Abzug aller TOTP-Geheimnisse mit
einer Abfrage geht aus dem Web-Prozess nicht mehr. Das Konto einer Sitzung
steht als berechnete Spalte `user_sessions.user_id` mit Index (0170): Die
Abfragen je Konto lesen nicht mehr jede Zeile. Der Start prüft die Rollenform:
Ein reiner Webprozess, dessen Systemrolle eine der drei Tabellen noch direkt
erreicht, startet im Betrieb nicht (`checkWebSignInTables()`, Abhilfe:
`app-role.sh` erneut, Dienst `db-grants`) — `system-role-web-db`.

**Die Web-Systemrolle hat kein `BYPASSRLS` mehr (0183) und keine Policy (0221–0225).**
`app-role.sh` setzt sie `NOBYPASSRLS`, entfernt jede Policy `system_web` und verweigert eine Tabelle
mit Zeilenschutz in `web_tables`. Ein später von Hand vergebenes Tabellenrecht öffnet so keine
Zeilen. Das Freigabe-Protokoll (`share_access_log`) erreicht sie nur über `share_log_access()`. Der
Start prüft, dass die Systemrolle eines Webprozesses die Funktionen trägt (`systemFrameActs()`) und
keine Tabelle mit Zeilenschutz direkt erreicht (`checkWebSignInTables()`, sonst „still reaches …
directly“, Abhilfe `db-grants`) — `system-role-web-db`.

**Was quer über Konten geht, steht auf einer Liste.** Jeder Aufruf von
`asSystem()`, `inSystemContext()` und `inSystemFrame()` steht mit Begründung je
Datei in `Web-App/scripts/checks/system-frames.json`;
`scripts/checks/check-system-frames.js` (`npm run lint`) lässt keinen neuen
durch und verlangt, dass ein entfallener aus der Liste geht. Im Web-Prozess führt ein
Systemrahmen nur noch zur Web-Systemrolle und damit zu den Funktionen der Eigentümerin; im Dienst
`jobs` zur Jobs-Systemrolle mit ihren Policies `system_jobs`.

**`FORCE ROW LEVEL SECURITY` (0172).** Alle Tabellen mit Policies erzwingen den
Zeilenschutz auch für ihre Eigentümerin. Die Migrationsrolle (Eigentümerin der
Datenbank) behält ihren Weg über eine ausdrückliche Policy `database_owner …
TO pg_database_owner`: Migrationen und die `SECURITY DEFINER`-Funktionen der
Eigentümerin arbeiten über alle Konten, und `FORCE` könnte sie ohnehin
aufheben. Eine Rolle, die Tabellen besitzt, ohne die Datenbank zu besitzen
(Restore unter fremdem Namen, alte Installation mit Laufzeitrolle als
Eigentümerin), unterliegt den Policies; die Ausnahme steht sichtbar in
`pg_policies` — `rls-coverage-db`.

Gutscheine, Kaufpreise, Sammlung, Papierkorb, Merkliste, Preisalarme,
Teilezusammenfassungen, Importe, Idempotenz und die Kopien vor Migrationen
erreicht sie nicht, Konten und Zugänge nur je Aufruf über eine Funktion. Fehlt in einem
Systemrahmen einer Anfrage ein Filter, bleibt der Fehler auf die kontolosen Tabellen beschränkt. `test/db/system-role-web-db.test.js` hält
die Liste fest; alle Tests über `testServer` laufen mit dieser Rolle.

**Codeausführung im Prozess.** Wer im Web-Prozess Code ausführt (eingeschleuste
Abhängigkeit, RCE), hat Laufzeit- und Web-Systemrolle, nicht die Jobs-Rolle. Mit
der Laufzeitrolle erreicht er nur Konten, deren Sitzungs-ID oder Token er im
Klartext hat — die Anfragen, die während des Einbruchs durch den Prozess laufen.
Ein Konto nach dem anderen still über `app.account` lesen geht nicht mehr; Token-Hashes liest die
Web-Systemrolle nur noch einzeln zu einem bekannten Hash (0222), Sitzungszeilen ebenso (0171).

Die Web-Systemrolle schreibt Sitzungen (über `session_write()` und `session_update()`) und Tokens (über
`sys_token_create()`/`sys_token_swap()`: Anmeldung, QR-Kopplung) und liest die Sitzungsversion. Wer Code im Web-Prozess
ausführt, kann damit selbst eine Sitzungszeile oder ein Token für ein beliebiges
aktives Konto anlegen und es nachweisen. **Still geht das nicht mehr**
(Migration 0151): Trigger der Eigentümerin schreiben für jede Zeile, die ein
Konto bekommt (INSERT, Upsert, geänderte `userId` oder `sid`, neues oder
umgeschriebenes Token) eine Meldung in `sign_in_notices`; der Dienst `jobs`
schickt sie nach rund zwei Minuten als Mail „Neue Anmeldung“ mit „Das war ich
nicht – Konto sperren“, höchstens eine je Konto und Stunde
(`src/account/login/signInNotices.ts`). Laufzeit- und Web-Systemrolle können die
Meldungen weder ändern noch löschen und `known_devices` nicht schreiben. Fallen
lassen kann eine Meldung nur die Datenbank selbst:
- `confirm_known_device()` mit dem Geheimnis des Geräte-Cookies `__Host-device`
  (256 Bit, httpOnly, 400 Tage, im Cookie mit dem Datenschlüssel verschlüsselt;
  ein älteres Klartext-Cookie gilt noch und wird bei der nächsten Anmeldung
  verschlüsselt), dessen SHA-256 für dieses Konto schon bekannt ist. Ein unbekanntes Gerät wird nur zusammen mit einer offenen Meldung
  eingetragen — über eine ältere Sitzung lässt sich keines still bekannt machen.
- das erste Gerät eines Kontos, das noch nie eine Sitzung, ein Token, eine
  Meldung oder ein Gerät hatte; Konten von vor 0151 tragen dafür eine Marke.
- eine Token-Erneuerung, bei der beim COMMIT der lebende Vorgänger desselben
  Kontos und derselben Familie auf das neue Token zeigt, auf die Überlappung
  gekürzt ist und keinen anderen Nachfolger hat (aufgeschobener
  Constraint-Trigger). Ein ersetzter Vorgänger lässt sich danach nicht wieder
  beleben (`sign_in_token_guard`).
— `sign-in-notices-db`.

Was bleibt, ehrlich:
- **Gerade aktive Sitzungen und Geräte:** Anfragen, die während des Einbruchs
  durch den Prozess laufen, zeigen ihm Sitzungs-ID, Token und Geräte-Cookie. Damit
  liest er dieses Konto ohne neue Zeile, und mit dem Geräte-Geheimnis legt er
  eine Sitzung an, die als bekanntes Gerät gilt.
- **Mail umleiten oder abschalten:** Die Web-Systemrolle schreibt
  `global_settings` (SMTP-Server, Benutzer, Absender) und über die Adressfunktionen `users.email`. Wer den
  Versand abschaltet, lässt die Meldungen ungesendet; `jobs` trägt sie dann ins
  Verwaltungsprotokoll ein (`new_device_unmailed`), das nur anfügbar ist. Wer den
  SMTP-Server oder die Adresse des Kontos auf sich umstellt, liest die Mail
  selbst; beides bleibt als Änderung sichtbar, wird hier aber nicht gemeldet, weil dieser Code an
  der Einstellungsseite vorbei schreibt. Eine Änderung dort wird gemeldet (siehe die Administrator-Schritte).
- **Gefälschte Erneuerung:** Sie bleibt ohne Mail, beendet aber das Token des
  echten Geräts nach fünf Minuten; die App meldet sich ab bzw. meldet die
  Wiederverwendung (`token_reused`), sobald der Angreifer das neue Token benutzt.
- **Ein Konto ohne jede Anmeldung** (neu angelegt, noch nie angemeldet): Die
  erste Sitzung darauf gilt als erstes Gerät. Das echte erste Gerät meldet dann
  eine neue Anmeldung.
- **Passwörter und Verwalterrecht** setzt die Web-Systemrolle weiterhin; das ist
  laut (Mails an das Konto, Verwaltungsprotokoll), aber möglich. Ganz schliessen
  liesse sich das nur, wenn die Datenbank die Anmeldung selbst prüft (argon2 läuft
  in der App, nicht in PostgreSQL).

Mit `ROLE=both` hat der eine Prozess die Jobs-Rolle; eingeschleuster Code darf
dort jedes Konto per `assert_account()` nennen, der Gewinn gegen Codeausführung
entfällt. Darum verweigert der Start im Betrieb einen Prozess mit `ROLE=both`
oder ohne `ROLE` (`[start] ROLE=both … start refused`); das Image gibt keine Rolle
vor, `compose.yaml` setzt `ROLE: web` und `ROLE: jobs`. Wer bewusst einen Prozess
betreibt, bestätigt es mit `ROLE_COMBINED_CONFIRMED=1` und verzichtet auf diese
Schicht; `npm run dev` ist ausgenommen. Wer
Code im Dienst `jobs` ausführt, hat Jobs- und volle Systemrolle. Dagegen helfen nur
Lieferkette, Container-Härtung (ohne root, schreibgeschützt) und die getrennte
Migrationsrolle, die keinem Prozess der App gehört. Das Verwaltungsprotokoll ist
für beide Systemrollen nur anfügbar: Eine Spur lässt sich so nicht nachträglich
tilgen. Der Klartext des Nachweises geht als Parameter an PostgreSQL; mit
`log_statement` oder `log_min_duration_statement` stünde er im Protokoll der
Datenbank. `compose.yaml` startet PostgreSQL darum mit `log_parameter_max_length=0` und
`log_parameter_max_length_on_error=0` — `compose-hardening`; wer die Datenbank selbst
betreibt, setzt beides ebenso.

5. **Lieferkette** — npm-Pakete, Actions, Container-Images, fremde
   Antworten von Rebrickable, Brickset, LEGO.

## Schutzmassnahmen

### Transport (1)
- HTTPS als Standard: Caddy vor der App, die App veröffentlicht keinen Port;
  Port 80 leitet nur um, `/ca.crt` gibt es nur über HTTPS (nach einmal
  bestätigter Warnung, Abgleich des Fingerabdrucks): `compose.yaml`,
  `Caddyfile`, `routes/certificate.ts` — `compose-hardening`, `tls-root-db`.
- Keine CA ohne Namensbeschränkung als stiller Rückfall: Caddy startet nur mit
  eigener, auf `BRICK_HOST` beschränkter CA (`scripts/ops/setup-ca.sh`), mit
  `BRICK_TLS=acme` (öffentlicher Name) oder ausdrücklich mit
  `CA_WITHOUT_NAME_CONSTRAINTS=yes`; ohne Aussteller aus dem Startskript ist
  das Caddyfile ungültig. Das Protokoll von Caddy und `setup-ca.sh`
  nennen den SHA-256-Fingerabdruck der Wurzel zum Abgleich auf dem Gerät —
  `ca-own-root`.
- Anmeldewege (Passwort, Passkey, QR, Registrierung, Rücksetzen) nehmen an
  Caddy Rümpfe bis 16 KB und je Adresse 120 Anfragen in der Minute an und gehen
  ohne Verbindungsgrenze an die App: Die
  Zahl gleichzeitiger Passwortprüfungen begrenzt die Schranke des Servers
  (`src/account/credentials/hashLimit.ts`, Vorrang bekannter Anmeldungen, sonst 503),
  die Raten je Adresse und Konto zählt der Server — `caddy-login-brake`,
  `hash-limit-db`.
- Passwörter als argon2id (64 MiB, 3 Durchläufe, Parallelität 1 — die speicherarme Wahl aus
  RFC 9106, über der OWASP-Untergrenze von 19 MiB: `src/account/credentials/passwordHash.ts`); ein
  alter bcrypt-Hash gilt, bis die nächste Anmeldung ihn ersetzt — `password-argon2-db`. bcrypt rechnet dafür in
  höchstens 4 Worker-Threads (weniger bei kleinerem cgroup-Kontingent, mehr
  mit `BCRYPT_WORKERS`); untätige enden nach 60 s — `bcrypt-pool`.
  Solange noch ein bcrypt-Hash in der Tabelle steht, rechnet jede Prüfung
  einmal argon2 und einmal bcrypt (zum höchsten alten Kostenfaktor, gegen den
  echten Hash und einen Platzhalter der anderen Art): Sonst verriete die
  Antwortzeit ruhende Konten mit altem Hash — `login-time-equal-db`.
- Langsame Clients erreichen die App nicht: Caddy liest den Rumpf der
  Anmeldewege ganz (`request_buffers 32KB`, grösser als `max_size`), bevor er
  ihn weiterreicht; Köpfe müssen in 10 s da sein. Die App
  selbst: Kopf 15 s, ganze Anfrage 5 min (Uploads), ohne Anmeldung Rumpf
  10 s (sonst 408 `request_too_slow`): `Caddyfile`, `src/infra/httpDeadlines.ts`,
  `bodyDeadline` in `src/account/http/requestLimits.ts` — `caddy-login-brake`,
  `security-server-limits-db`.
- Die Wurzel signiert die Blätter (`sign_with_root`) und steht in der
  ausgelieferten Kette; die App pinnt ihren SPKI-Fingerabdruck aus dem QR-Code
  (`fp`): `src/infra/tlsRoot.ts`, `routes/auth.ts` — `tls-root-db`.
- Daneben trägt der QR-Code (optional) `leaf`, den SPKI-Fingerabdruck des
  Zertifikats, das der Server unter seiner eigenen Adresse zeigt. Der Server
  nimmt ihn nur auf, wenn die Kette gegen die öffentlichen Wurzeln oder die
  interne CA hält; sonst fehlt das Feld. Die App
  vergleicht ihn beim ersten Kontakt und bricht bei Abweichung ab
  (`CODE_MISMATCH`, nicht bestätigbar); fehlt das Feld (ältere Server), gilt die
  gewöhnliche Kettenprüfung: `src/infra/tlsLeaf.ts`, `ServerTrust.kt` — `tls-leaf`,
  `tls-root-db`, `CertificatePinTest`.
- <a id="server-proof"></a>**Der Server weist sich selbst aus** gegenüber einer angemeldeten App, die ihren Pin
  verloren hat oder einen neuen Serverschlüssel sieht; niemand muss scannen oder abtippen (`POST /auth/server-proof`,
  `src/account/deviceAuth/serverProof.ts`, Migration 0282; App: `ServerProof.kt`, `PinTrust.kt`,
  `ServerProofClient.kt`; gemeinsame Fälle: `shared/server-proof.json`) — `server-proof-db`,
  `tls-proof-address`, `ServerProofTest`, `ServerConfirmationTest`, `ServerProofClientTest`:
  - Beide Seiten kennen K, das SHA-256 des App-Tokens (`api_tokens.token`). Die App schickt nur einen Hash von K
    unter einem eigenen Etikett (er benennt die Zeile) und 32 Zufallsbytes. Kein Token, kein K, kein Kopf der
    Anmeldung und nichts anderes über diese Verbindung.
  - Die Antwort ist der Fingerabdruck des eigenen Blatts und ein HMAC-SHA256 unter K über
    `brickinventory-server-proof:v1`, Zufallswert, Host, Port und diesen Fingerabdruck. Host, Port und Fingerabdruck
    sind die eigenen des Servers (`APP_BASE_URL`, sein Zertifikat) und kommen nie aus der Anfrage; eine App, die eine
    andere Adresse verwendet, nimmt den Nachweis nicht an.
  - Der Server schaut sein Zertifikat dort nach, wo TLS endet (`TLS_PROOF_ADDRESS`, bei `UPSTREAM_PROXY=none`
    von selbst Caddy), nie unter dem öffentlichen Namen: Wer dessen DNS kontrolliert, hat ein gültiges Zertifikat und
    würde auch dort antworten, und der Server bürgte für ihn. Ohne bekannte Adresse gibt es keinen Nachweis (503).
  - Die Datenbank rechnet das HMAC (`sys_token_server_proof`), und nur über diese feste Form; K erreicht den
    Web-Prozess weiterhin nie. Ein unbekannter, abgelaufener, widerrufener oder gesperrter Zugang bekommt dieselbe
    Art Antwort unter einem Schlüssel, den niemand kennt; Inhalt und Aufwand sind gleich. Fragen ändert nichts: Die
    Überlappung eines getauschten Tokens endet nicht. 120 Fragen je Stunde und Adresse, dazu Caddys Bremse der
    Anmeldewege.
  - Die App prüft das HMAC in konstanter Zeit und vergleicht den Fingerabdruck mit dem Blatt des Handshakes, der
    gefragt hat. Gleich: Wurzel und Blatt werden gemerkt wie nach einem gescannten Code. Ein gültiger Nachweis für
    einen anderen Schlüssel: Die Verbindung wird abgelehnt und lässt sich nicht bestätigen (`PROOF_MISMATCH`). Alles
    andere (älterer Server, keine Antwort, kein gültiger Nachweis): der Dialog wie bisher. Nur unter einer öffentlich
    gültigen Kette; bei unbekannter oder Nutzer-CA bleibt der Dialog, bei der ersten Anmeldung der QR-Code.
  - Ein **Passkey** gilt bewusst nicht als Bestätigung: Er weist den Nutzer gegenüber dem Server aus, nicht den Server
    gegenüber dem Nutzer, und eine Stelle dazwischen kann die Antwort weiterreichen.
- `TRUST_PROXY` nennt genau Caddy; dahinter Cookie mit `Secure` und HSTS:
  `src/infra/config.ts` (`cookieSecure`), `startup/app.ts` — `tls-root-db`, `hsts`.
- Die Schlüssel der CA bleiben bei Caddy: Die App sieht den Ordner nur lesend
  und als Nicht-root nur die vom Entrypoint kopierte Wurzel.

### Anmeldung und Sitzung (2, 3)
- „Passwort ≠ Benutzername“ gilt auch beim Ändern mit App-Token und beim
  Setzen durch den Verwalter (Name aus der Tabelle) — `password-rule-db`.
- **Schrittweise Bestätigung (Step-up) für die Kontoschritte und für jeden dauerhaften
  Zugang** (Entscheid des Inhabers):
  - Kontoschritte: E-Mail ändern (`PUT /auth/profile` mit neuer Adresse), Passwort ändern
    (`POST /auth/change-password`), zweiten Faktor einrichten, abschalten oder neue
    Wiederherstellungscodes (`/auth/second-factor/setup|disable|codes`) und Konto löschen
    (`DELETE /auth/account`).
  - Dauerhafte Zugänge, die eine erbeutete Sitzung überleben würden: dauerhaften App-Token
    anlegen (`POST /auth/token-create`), QR-Zugang anlegen (`POST /auth/qr-token`), Passkey
    anlegen und löschen (`POST /auth/passkey/register/options`, `DELETE /auth/passkeys/:id`,
    immer, auch ohne TOTP), einem Haushalt beitreten
    (`POST /settings/household/redeem`; dort heisst das Codefeld `factor_code`, weil `code`
    der Einladungscode ist) und eine Freigabe zum Ansehen anlegen oder verlängern
    (`POST /api/v2/shares`, `POST /api/v2/shares/:id/extend`: Link und Code lesen bis zum Ablauf
    weiter, auch nach einer Sperre der erbeuteten Sitzung).
  - Für Sitzung **und** App-Token gleich.
  - Beweis: Mit aktivem zweitem Faktor nur dieser — TOTP-Code, Wiederherstellungscode
    oder Passkey mit Nutzerprüfung (UV); das Passwort allein genügt dann nicht. Ohne
    zweiten Faktor das aktuelle Passwort. Jeder Schritt braucht seinen eigenen Beweis (eine
    Ausnahme unten); es gibt kein Zeitfenster: Ein TOTP-Schritt, ein Wiederherstellungscode und eine
    Passkey-Challenge gelten je einmal.
  - Ein Mechanismus: Die Route trägt im Vertrag `stepUp` (`stepUpProof()` in
    `src/contract/base.ts`, OpenAPI `x-step-up`), prüft mit `requireStepUp()`
    (`src/account/http/stepUp.ts`, Regel `checkStepUp()` in
    `src/account/credentials/passwordConfirmation.ts`) oder entscheidet ausdrücklich
    `stepUpNotNeeded()`. Antwortet eine so markierte Route mit Erfolg, ohne entschieden
    zu haben, macht `contractRouter` daraus 500. Idempotenz wiederholt solche Antworten
    nie. Ohne Beweis 400 `current_password_required` bzw. `second_factor_required` mit
    `step_up` (`password`/`second_factor`) und `passkey`; falsch zählt in die
    Bestätigungsbremse je Zugang und Konto (`passwort`/`faktor`), der Inhaber erfährt es
    per Mail. Die Web-Oberfläche fragt im Dialog `stepup-modal`
    (`withStepUp()` in `js/generic/confirm-prompt.js`), die App vor dem Aufruf.
  - Gutscheine aufdecken (Nummer und PIN, PDF, Export aller PDFs: `POST /vouchers/:id/plaintext`,
    `/vouchers/:id/pdf-grant`, `/vouchers/export/pdf-grant`; Entscheid des Inhabers 08.12.2026):
    ein Beweis, dann ein **Freigabefenster** für diesen Zugang, 5 Minuten ohne Gutscheinschritt,
    höchstens 30 Minuten (`src/account/http/revealRelease.ts`). Im Browser liegt das Fenster in
    der serverseitigen Sitzung und endet mit der Abmeldung; ein App-Zugang mit Geräteschlüssel
    öffnet es mit der signierten Freigabe (Fingerabdruck oder Displaysperre), einer ohne Schlüssel
    mit demselben Beweis wie im Browser. Als Beweis zählt hier ein Passkey mit Nutzerprüfung auch
    ohne zweiten Faktor: Er belegt die Anwesenheit am eingerichteten Gerät und legt keinen Zugang
    an. Das erste Aufdecken je Zugang und Monat meldet dem Inhaber eine Mail mit „Konto sperren“
    (`voucher_revealed`). Gutschein löschen bleibt ohne Beweis (rückgängig machbar) —
    `voucher-release-db`, `step-protection-db`, in der App `VoucherPlaintextTest`.
  - Endgültiges Löschen (`DELETE /inventory`: alles in den Papierkorb, `DELETE /trash`: Papierkorb
    leeren, `DELETE /trash/:id`: ein Eintrag, im Elternkonto samt Unterkonten) lässt sich nur aus
    einer Sicherung zurückholen: Sitzung und App-Zugang verlangen den Beweis, die Frage ist der
    einzige Dialog. Eine Übergangsfrist gibt es nicht mehr; `APP_DELETION_STEP_UP_FROM=off` verweigert
    den Start. Einzige Ausnahme: Veröffentlichte Apps unter `X-App-Api` 4 (`TRASH_DELETE_STEP_UP_FROM`)
    senden beim einzelnen Eintrag keinen Beweis und löschen ihn bis 2027-02-01 mit der Anmeldung allein
    (`sunset` des Eintrags `trash-delete-without-step-up` in `compat.json`; die Ausnahme endet von
    selbst, ohne Schalter) — `mass-deletion-step-up-db`, `protection-off`.
  - Verwalterschritte (`POST /auth/users`, `PUT /auth/users/:id/{admin,active,approve,password}`,
    `DELETE /auth/users/:id`, `DELETE /auth/users/:id/second-factor` und globale Werte in
    `POST /settings`) verlangen einen frischen Beweis (Feld `admin_password`, sonst wie oben), damit
    ein erbeutetes Verwalter-Cookie allein keine Rechte vergibt. Danach bleibt ein **Verwalterfenster**
    in der serverseitigen Sitzung offen, 5 Minuten ohne Verwalterschritt, höchstens 15 Minuten
    (`requireAdminStepUp()` in `src/account/http/stepUp.ts`); jeder frische Beweis einer
    Verwaltersitzung öffnet es. App-Tokens haben kein Fenster: Sie brauchen Schrittfreigabe des
    Geräts **und** Beweis. Eigene Werte in `POST /settings` bleiben ohne Beweis. Ohne Beweis bleiben
    bewusst die Betriebsschalter (Cache, Hintergrundarbeiten, Proben, Design, Ersteinrichtung
    abschliessen, SMTP-Test) und der Import der Konfiguration, der heikle Werte (Mailserver,
    Registrierung, API-Schlüssel) ohnehin nie übernimmt — `admin-step-up-db`, `step-protection-db`. Einen geänderten
    Mailserver, die Registrierung oder einen API-Schlüssel meldet eine Mail allen Administratoren, einen neuen
    Mailserver über den bisherigen (verschickt der nichts mehr, steht es nur im Verwaltungsprotokoll) —
    `smtp-change-notice-db`.
  - Alle übrigen Schritte (eigene Einstellungen, Token widerrufen, „andere beenden“) fragen
    weiter nichts nach; ältere Apps dürfen die
    Felder dort senden, der Server übergeht sie (`legacyConfirmation()`) — `login-is-enough-db`.
  - Wer den zweiten Faktor verloren hat: Der Verwalter entfernt ihn
    (`DELETE /auth/users/:id/second-factor`, nach 24 Stunden mit Mail und Abbruchlink,
    Eintrag `second_factor_removed` im Verwaltungsprotokoll); danach gilt wieder das
    Passwort als Beweis — `step-up-db`, `admin-takeover-db`.
  - Einzige Ausnahme, die erzwungene Ersteinrichtung (Entscheid des Inhabers):
    Die Anmeldung mit dem Startpasswort gilt als Beweis für den erzwungenen
    Passwortwechsel, dieser Wechsel als Beweis für die erzwungene Einrichtung des zweiten
    Faktors (Verwalter ohne Faktor); ebenso eine frische Anmeldung eines Verwalters ohne
    Faktor für dessen Einrichtung. Nur in der Browser-Sitzung (kein App-Token), nur für
    genau diesen einen Schritt, einmal und höchstens fünf Minuten
    (`src/account/http/onboardingProof.ts`, `requireStepUp(…, schritt)`). Ein mitgesandter
    Beweis wird wie immer geprüft; eine gewöhnliche Sitzung braucht ihn weiter —
    `onboarding-step-up-db`.
  - Tests: `step-up-db` (jede markierte Route ohne Beweis abgelehnt, mit falschem
    abgelehnt, mit Beweis angenommen, Sitzung und Token), `household-join-db`,
    `passkeys-db`, `step-up-ui`, `step-up-lasting-access-browser` (Haushalt und QR im
    echten Browser), `second-factor-sensitive-db`, `share-lasting-access-db` und `shares-owner-ui`
    (Freigaben); in der App `SettingsViewModelTest` (Haushaltsbeitritt über `StepUpGate`) und
    `SharesPageTest` (Freigabe einladen und verlängern über `StepUpGate`). Die App legt selbst weder
    App-Token noch QR-Zugang an; diese Schritte gibt es nur in der Web-Oberfläche.
  Die Mail an die alte Adresse trägt „Das war ich nicht“: ein Einmal-Link,
  der die Adressänderung zurücknimmt und alle Zugänge beendet — `email-not-me-db`.
  Die Hinweis-Mails nach Passwortwechsel, abgeschaltetem zweitem Faktor, neuem dauerhaftem
  App-Zugang (Einstellungen), neuem Passkey, neuer QR-Kopplung, Haushaltsbeitritt, neuer oder
  verlängerter Freigabe (`share_created`, `share_extended`) und neuem Gerät tragen
  „Das war ich nicht – Konto sperren“: ein signierter Link (7<!-- = LOCK_DAYS --> Tage, einmal
  gültig; der Verbrauch bleibt 8<!-- = USED_LINK_DAYS --> Tage vermerkt, länger als der Link
  lebt; `src/account/accountLock.ts`, `deleteOldCounters()`), der alle Sitzungen, Tokens und Passkeys beendet, alle
  Freigaben widerruft (Gastsitzungen und offene Codes fallen mit), die bekannten
  Geräte vergisst (0151), wie
  „Passwort vergessen“ die Verknüpfung mit Hauptkonten und offene Haushaltseinladungen
  löst, eine offene Adressänderung verwirft und das Passwort durch ein unbekanntes ersetzt;
  die Mail `account_locked` nennt, was wegfiel, auch die Zahl der widerrufenen aktiven Freigaben. Eine App-Anmeldung (Passwort, Passkey, QR)
  meldet nur noch die Datenbank als neues Gerät (0151); die frühere sofortige Mail
  `token_added` des Web-Prozesses entfiel dort, sie wiederholte die Meldung nur und liess sich
  vom Prozess selbst unterdrücken (Entscheid des Inhabers 08.12.2026). Zurück nur über „Passwort vergessen“,
  Eintrag `account_locked` im Verwaltungsprotokoll — `account-lock-db`,
  `account-lock-more-notices-db`, `sign-in-notices-db`, `mail-link-lock-ui`. Eine Signatur, die nicht aus
  64 Hex-Zeichen besteht, ist „Link ungültig“ (`sameSignature` in `src/infra/secret.ts`).
- Der Code beim Einrichten des zweiten Faktors hat eine Bremse je Konto
  **und** Zugang (Sitzung, gehasht, oder Token-Familie über `created_at`, das
  der Tausch erbt): `src/account/credentials/passwordConfirmation.ts`,
  `src/account/credentials/loginLimiter.ts` — `second-factor-db`.
- Kein Passwort-Orakel für gesperrte und unbestätigte Konten: Sie bekommen bei
  richtigem Passwort dieselbe Antwort wie bei falschem (ohne Code
  `second_factor_required`, mit Code `credentials_or_code_invalid`; gezählt als Fehlversuch). Einen neuen Bestätigungslink gibt
  `POST /auth/bestaetigung-erneut` mit gleicher Antwort und Dauer für jede
  Adresse — `account-deactivate-db`.
- Kein Passwort-Orakel bei zweitem Faktor (Entscheid des Inhabers): Ohne Code antwortet ein Konto mit aktivem zweitem
  Faktor immer 401 `second_factor_required`, ob das Passwort stimmt oder nicht; ein
  unbekannter Name antwortet genauso. Der Hash läuft in jedem Fall (gleiche Dauer), und
  der Versuch zählt in jedem Fall als Fehlversuch (gleiche Sperre). Erst mit Code prüft
  der Server beides: Ist Passwort **oder** Code falsch, heisst es
  `credentials_or_code_invalid`; ein falsches Passwort verbraucht den Code nicht. Auch
  die Sperre nach 20 falschen Codes in 24 Stunden (danach nur noch Wiederherstellungscode
  oder Passkey) zeigt sich nicht als eigene Antwort, nur per Mail an den Inhaber. Das
  Passkey-Angebot (`passkey`) richtet sich nach dem Server, nicht nach dem Konto
  (`src/account/login/loginCheck.ts`) — `login-password-oracle-db`, `second-factor-db`,
  `second-factor-daily-limit-db`. Auch ein falsches Passwort auf einem Konto **ohne**
  zweiten Faktor antwortet ohne Code `second_factor_required` (`checkPassword()`): Ein
  solches Konto unterscheidet sich so nicht von einem unbekannten Namen oder einem Konto
  mit Faktor. Web-Oberfläche und App zeigen nach
  `second_factor_required` das Codefeld (im Web mit dem Hinweis, dass sich Name und
  Passwort erst danach zeigen); ein geänderter Name blendet es wieder aus.
- Sperre je Adresse und je Konto mit wachsender Wartezeit:
  `src/account/credentials/loginLimiter.ts` — `login-lock-db`, `ip-throttle-parallel-db`.
- „Bekannt“ ist ein Browser, der sich mit diesem Konto schon angemeldet hat
  (Geräte-Cookie `__Host-device`, 30 Tage), nicht eine Adresse: Ein Fremder
  hinter demselben NAT oder Proxy erbt so die Ausnahme des Inhabers von der
  Kontobremse und der Adresssperre nicht. Die App schickt kein Geräte-Cookie
  und gilt nie als bekannt — `login-lock-db`, `login-spraying-db`,
  `login-known-device-db`.
- Tagesgrenze: Nach 50 Fehlversuchen in 24 Stunden gilt das Passwort nur noch
  mit zweitem Faktor. Unbekannte Geräte zählen gemeinsam, jedes bekannte
  Gerät für sich; ein Fremder sperrt den Inhaber so nicht an seinen Geräten aus. „Passwort vergessen“ leert
  alle Zähler. Ohne zweiten Faktor bekommt der Inhaber für einen gesperrten neuen
  Ort einen signierten, einmal gültigen Link, der diese Adresse einen Tag lang wie
  eine bekannte zählen lässt (je Adresse eine Mail pro Stunde, zehn am Tag):
  `src/account/credentials/loginLimiter.ts` — `login-daily-limit-db`.
- Sitzung: `httpOnly`, `sameSite=strict`, `secure` hinter TLS (sonst `auto`: Secure,
  sobald die Anfrage über https kam — `session-cookie-db`), Leerlauf- und
  Höchstdauer, neue Sitzungs-ID beim Anmelden: `src/account/session/sessionDeadline.ts`,
  `src/account/accesses/accessEnd.ts` — `session-idle-db`, `session-max-duration`, `session-app-db`, `auth-sessions-db`.
- Passwortwechsel und Kontolöschung beenden Sitzungen und Tokens —
  `auth-sessions-db`, `token-runtime-db`. Jedes Beenden aller Zugänge (`endAccesses()` in
  `src/account/accounts/accounts.ts`: Passwortwechsel, „Passwort vergessen“, Sperrlink, „Das war ich nicht“
  bei der Adressänderung, Deaktivieren, fällige Übernahme durch den Verwalter) widerruft auch alle
  Freigaben des Kontos, in derselben Transaktion (die Funktion reicht `startup/wiring.ts` aus
  `src/shares` hinein) — `share-lasting-access-db`.
- Beendete Sitzungen bleiben beendet: Jede Sitzung trägt
  `users.sitzungs_version` von der Anmeldung; wer Zugänge beendet (Passwort,
  Sperre, Rolle, Löschen, „andere beenden“, 2FA eingeschaltet), erhöht sie,
  jede Anfrage vergleicht (5 s Zwischenspeicher je Konto, den eine Erhöhung in jedem
  Web-Prozess über NOTIFY sofort leert; ohne Horch-Verbindung keiner). Eine von einer
  laufenden Anfrage zurückgeschriebene Zeile gilt damit nicht mehr:
  `src/account/session/sessionVersion.ts` — `session-version-db`, `session-version-processes-db`.
- Drosseln je Adresse zählen ein IPv6-/64 als eine Adresse, IPv4 in IPv6 als
  IPv4: `throttleAddress()` in `src/infra/throttleAddress.ts` — `throttle-ipv6-db`.
- App-Anmeldung: Token mit fester Höchstdauer ab Anmeldung, die der Tausch erbt:
  `TOKEN_MAX_DAYS`, Vorgabe 90<!-- = TOKEN_MAX_DAYS --> Tage. Jeder Zugang endet so; ein
  Wunsch der App nach mehr wird auf diese Grenze gekürzt, Altbestände ohne Ende kappt der
  Aufräumlauf (`boundUnlimited()`) — `token-scope-rotation-db`.
- Tokens mit Scope: `app` hat nie Verwalterrechte, QR-Codes geben nur `app`;
  Verwalterrouten verlangen Sitzung oder Scope `voll`. Gleitender Ablauf
  (`TOKEN_IDLE_DAYS`, Vorgabe 90<!-- = TOKEN_IDLE_DAYS --> Tage), Tausch über
  `/auth/rotate-token` mit 5 min Überlappung; die frühere Wahl „unbegrenzt“ gibt es nicht
  mehr, ältere Seiten senden sie noch und bekommen die Höchstdauer;
  Geräteliste mit Scope, Netz und Ablauf: `src/account/deviceAuth/deviceToken.ts` —
  `token-scope-rotation-db`, `token-grace-period-db`.
- Scope `voll` prägt die Anmeldung nur mit zweitem Faktor (Code oder Passkey) oder
  über die Passkey-Anmeldung; ein Passwort allein gibt `app`, auch wenn `voll`
  verlangt war. Verwalterrouten verlangen mit dem Token zusätzlich die
  Schrittfreigabe des Geräteschlüssels — `full-scope-token-db`.
- Passkeys (WebAuthn) ohne Passwort und als zweiter Faktor; Challenge nur
  einmal gültig, Zähler, Herkunft aus `APP_BASE_URL` oder einem
  angenommenen App-Zertifikat (veröffentlichte App, `PASSKEY_ANDROID_CERTIFICATES`) — beim Anmelden wie beim
  Anlegen; die App legt Passkeys über den Credential Manager an, mit demselben Step-up wie
  der Browser: `src/factors/passkeys.ts` — `passkeys-db`. TOTP: `src/factors/secondFactor.ts` — `second-factor-db`.
- „Nur Passkey“ je Konto (`users.passkey_only`, Migration 0164, Konto → Passkeys): Solange das
  Konto einen Passkey hat, öffnen weder Passwort noch TOTP-Code es, und als Step-up-Beweis
  zählt nur der Passkey. Die Anmeldung antwortet dabei wie ein Konto mit aktivem Faktor
  (`second_factor_required`), verrät also weder die Wahl noch das Passwort. Umschalten verlangt
  beide Richtungen den Step-up, Einschalten einen Passkey; jede Änderung meldet eine Mail,
  das Abschalten mit „Konto sperren“. Ohne Passkey (letzter entfernt, „Konto sperren“) gilt das
  Passwort wieder — `passkey-only-db`.
- `REQUIRE_SECOND_FACTOR=all` (Vorgabe; nur in Tests `admins`): Jedes Konto ohne TOTP und ohne wirksames
  „Nur Passkey“ bekommt nach der Anmeldung nur die Einrichtung des Code-Generators (403
  `second_factor_mandatory` für alles andere, wie bei Verwaltern): `openFactorRequired()` in
  `src/account/accounts/accounts.ts` — `admin-second-factor-db`.
- Schrittschutz der App: Den Geräteschlüssel nimmt der Server nur mit Android
  Key Attestation an (`src/devices/attestation/`): Kette bis zu Googles Wurzel,
  kein Glied auf Googles Widerrufsliste, Schlüssel im TEE oder StrongBox mit
  Gerätesperre bei jeder Benutzung, gesperrter Bootloader und verifizierter
  Start (RootOfTrust `deviceLocked`, `verifiedBootState = Verified`), auf Wunsch
  ein Mindest-Patchstand (`ATTESTATION_PATCH_MINIMUM`). Die Liste lädt der
  Job-Prozess alle sechs Stunden (Auftrag `widerrufsliste`); fehlt sie oder ist
  sie älter als `ATTESTATION_REVOCATION_DAYS` (7), nimmt der Server keinen neuen
  Schlüssel an, statt ungeprüft anzunehmen (UPGRADE.md bis 83d65e5d, §60) —
  `devices-attestation`, `step-protection-db`, `attestation-revocation-list-db`.
  Hat ein App-Zugang keinen Geräteschlüssel, lässt der Schrittschutz die
  Gutscheinschritte bis zur Route durch; Aufdecken verlangt dort einen Step-up-Beweis
  (Passwort, Code oder Passkey) und öffnet damit dasselbe Fenster wie die signierte
  Freigabe (`openProvenRelease`), Löschen geht ohne. Ein gestohlenes App-Token ohne
  Schlüssel liest damit keine PIN mehr (bis 08.12.2026 genügte die Displaysperre der
  App). Ein Zugang mit Schlüssel braucht weiter die Freigabe; Verwaltung und zweiter
  Faktor bleiben ohne Schlüssel zu (`device_key_missing`) — `step-protection-db`.
- **Gerätegebundene App-Tokens (Anfragesignatur, nach RFC 9449/DPoP)**: Ein Token allein soll
  nicht mehr genügen, wenn er vom Gerät kopiert wurde (Gerätesicherung, Schadsoftware, Protokoll
  eines Proxys).
  - Schlüssel: Die App erzeugt nach jeder Anmeldung (Passwort, Passkey, QR) einen eigenen
    Anfrageschlüssel im Keystore, EC P-256, nicht exportierbar, im TEE und ohne
    Nutzerauthentisierung oder Entsperr-Bedingung: Ausgang, Widget und Preisalarm signieren auch
    bei gesperrtem Gerät. Der Schrittschlüssel (Gerätesperre bei jeder Benutzung) bleibt für die
    Schritte. TEE statt StrongBox, weil jede Anfrage signiert wird: StrongBox braucht je Signatur
    ein Vielfaches und bedient nur wenige Vorgänge gleichzeitig (Bildraster).
  - Gebunden wird er **in der Anmeldung selbst**: Die App holt `POST /api/v2/auth/bind-nonce`
    (zustandslos: Zeit, Zufall und HMAC mit dem Datenschlüssel, gültig zehn Minuten), erzeugt den
    Schlüssel mit dieser Nonce als Attestierungs-Challenge und schickt die Kette als
    `request_key.chain` mit `POST /auth/login` bzw. `/auth/passkey/login`. Der Server prüft die
    Attestierung (Kette bis zur Wurzel, Widerrufsliste, gesperrter Bootloader, unser Paket, ohne
    Pflicht zur Gerätesperre) und bindet den Schlüssel an die neue Familie, bevor das Token die
    Antwort verlässt (`request_key_bound`). Ein Fenster, in dem ein kopiertes Token einen eigenen
    Schlüssel hinterlegen könnte, gibt es damit nicht. Hält die Kette nicht, gelingt die Anmeldung
    trotzdem, und die App hinterlegt wie ältere Fassungen separat: Nonce der Familie,
    `POST /api/v2/device/key` mit `purpose: "request"`, nur in den ersten zehn Minuten der Familie.
    Ein zweiter, anderer Schlüssel ersetzt den ersten nicht (`device_key_exists`); Tabelle
    `request_keys` (0155), je Familie eine Zeile.
  - Beweis: Kopfzeile `X-Request-Proof: v=2;ts=…;nonce=…;body=…;sig=…`. Signiert (SHA256withECDSA)
    sind die Zeilen `BrickInventory-Request/2`, Methode, Pfad mit Abfrage wie in der
    Anfragezeile, Zeit, Nonce, SHA-256 der gesendeten Bytes des Rumpfs (auch Multipart, leer für
    keinen), SHA-256 des Tokens und die Kopfzeile `Content-Type` (getrimmt, klein geschrieben,
    leer ohne): Sonst liessen sich dieselben Bytes unter anderem Typ ausliefern. Ohne `v` gilt
    Version 1 ohne die letzte Zeile, wie sie Apps unter `X-App-Api: 3` senden; von einer App mit
    API-Stufe 3 (sie signierte immer Version 2) und sobald `API_MIN_APP` 3 erreicht, von niemandem
    mehr (`compat: request-proof-v1`). Version 3 fügt als letzte Zeile die Herkunft des Servers an (`proofOrigin()`:
    Schema, Name und Port aus `APP_BASE_URL`, nie der `Host` der Anfrage, den ein Proxy ändern darf): Ein für eine
    Adresse erstellter Beweis gilt an keiner anderen. Der Server nennt diese Herkunft in
    `token_info.request_proof_origin` von `GET /auth/me`; eine App signiert Version 3 nur, solange sie der eigenen
    Adresse gleicht, sonst (LAN-Adresse, kein `APP_BASE_URL`, älterer Server) Version 2. Beide bleiben gültig, siehe das
    Restrisiko in ADR 0011. Eine abgelehnte Version 3 wiederholt die App einmal als Version 2 und bleibt dabei, bis der
    Server seine Herkunft wieder nennt (`ProofOrigin`, nur im Speicher); Freigaben signieren immer Version 2. Die Zeit darf ±120 s von der Uhr des Servers abweichen (die
    App gleicht über die Kopfzeile `Date` ab); die Nonce gilt je Familie einmal
    (`request_proof_nonces`, abgelaufene fallen beim nächsten Beweis der Familie und stündlich,
    der Bestand bleibt so auf ein Zeitfenster je Familie begrenzt). Den Rumpf hasht der Server
    beim Eingang, bevor ein Parser liest (`src/http/bodyDigest.ts`); passt er nicht, endet die
    Anfrage spätestens vor der Route. Vergleiche in konstanter Zeit, Beweise und Tokens stehen in
    keinem Protokoll.
  - Regel (klebrig): Hat die Familie einen Anfrageschlüssel, braucht **jede** Anfrage mit
    Bearer-Token den gültigen Beweis — API, `/auth/me`, Bilder, Dateien und der Tausch
    (`/auth/rotate-token`). Ohne Beweis 401 `request_proof_required`, mit falschem, altem,
    wiederholtem oder für einen anderen Rumpf 401 `request_proof_invalid`. Zurück zu „ohne“
    geht es nicht; der Tausch erbt die Familie und damit den Schlüssel. Einzige Ausnahme ist
    `POST /auth/logout`: Er beendet den Zugang nur, und der Abmeldeauftrag der App läuft ohne
    Schlüssel.
  - Übergang: Familien ohne Anfrageschlüssel (App bis android-v2026.11.30, Zugänge aus der
    Zeit vor dem Update, Geräte ohne Key Attestation, in der Web-App angelegte Tokens) arbeiten
    unsigniert weiter; ein mitgeschickter Beweis wird dort nicht geprüft. Nachholen lässt sich
    der Schlüssel nicht (zehn Minuten nach der Anmeldung): Wer ihn später hinterlegen dürfte,
    könnte es auch mit einem gestohlenen Token. Die neue App bindet darum bei jeder Anmeldung;
    eine alte Familie endet spätestens mit ihrer festen Höchstdauer (`TOKEN_MAX_DAYS`). Ab dem
    Tag in `REQUEST_PROOF_REQUIRED_FROM` gilt auch das nicht mehr. Ohne Wert gilt der 1. Februar
    2027 (`REQUEST_PROOF_DEFAULT_DAY`), in jedem Betrieb ausser `NODE_ENV=test`: Apps binden seit
    android-v2026.12.13.1, das lässt älteren Fassungen sieben Wochen fürs Update. Ein im Browser
    angelegter Token (`token-create`) bindet nie und endet deshalb schon nach `WEB_TOKEN_MAX_DAYS`
    (Vorgabe 30 Tage). Danach bekommt
    ein ungebundener Zugang `401 request_proof_required` mit dem Hinweis, die App zu aktualisieren
    und neu zu koppeln. `off` schaltet ab; der Betrieb startet dann nur mit
    `REQUEST_PROOF_REQUIRED_FROM` in `PROTECTION_OFF_CONFIRMED` (`startBans()`, `protection-off`). Wie viele lebende Zugänge noch ungebunden sind und ab
    wann sie enden, zeigt die Verwaltung unter „Hintergrundarbeiten“
    (`GET /api/v2/admin/request-binding`). Mit einem Tag: Eine Familie
    ohne Schlüssel, deren Zehn-Minuten-Fenster vorbei ist, bekommt bei jeder Anfrage und beim
    Tausch 401 `request_proof_required` und muss neu anmelden — auch eine nach dem Tag angelegte,
    die ihren Schlüssel nicht hinterlegt hat. Die Geräteliste zeigt je Zugang „Gerätegebunden“
    oder „Nicht gerätegebunden“ (`request_bound`) — `request-proof-required-db`.
  - `request-proof-db`; in der App `RequestSigningTest`, `RequestKeyBindingTest`,
    `LogoutCleansEverythingTest`.
- Passwörter vergleicht nur `passwordFits()` (`src/account/credentials/passwordHash.ts`):
  `bcrypt.compare` steht nur im Pool, `@node-rs/argon2` nur dort —
  `login-is-enough-db`. Den Notausgang des Verwalters
  (`DELETE /auth/users/:id/zweiter-faktor`) gibt es nur für fremde Konten.
  Eine neue E-Mail gilt auch beim Verwalter erst nach dem Link als bestätigt
  — `second-factor-sensitive-db`, `passkeys-db`, `household-join-db`.
- Hinweis-Mails bei neuem App-Token und QR-Zugang (Inhaber), neuem Verwalter
  und vom Verwalter entferntem zweitem Faktor (alle Verwalter, das Konto
  selbst): `src/account/accountNotice.ts` — `access-hint-db`.
- Mail „Neue Anmeldung“ bei jedem neuen Gerät (Browser ohne bekanntes
  Geräte-Cookie, jedes neue App-Token ausser einer Erneuerung), von der Datenbank
  erzwungen und vom Dienst `jobs` versandt, mit „Konto sperren“; siehe
  „Codeausführung im Prozess“ — `sign-in-notices-db`.
- Wiederherstellungscodes: 80 Bit, als HMAC mit Teilschlüssel des
  Datenschlüssels und an das Konto gebunden — `second-factor-db`. Codes von vor
  dem 01.11.2026 (50 Bit, ungesalzenes SHA-256) gelten nicht mehr: Die Anmeldung
  nimmt sie nicht an, Migration 0148 hat sie samt Spalte `old_valid_until` gelöscht
  — `legacy-recovery-codes-migration-db`.
- Verwalter gegen Verwalter: Passwort setzen, zweiten Faktor entfernen,
  deaktivieren, Rolle entziehen und löschen gelten erst nach 24 Stunden, mit Mail an
  das Ziel und alle Verwalter. Das Ziel bricht ab durch Anmeldung (Passwort,
  Passkey, QR-Abholung) oder über den einmal gültigen Link in seiner Mail; eine
  fällige Übernahme entfällt, wenn das Ziel inzwischen deaktiviert wurde:
  `src/account/admin/adminActions.ts` — `admin-takeover-db`.
- Löschen eines fremden Kontos gilt für **jedes** Konto erst nach 24 Stunden (nicht nur für
  Verwalter): Löschen ist endgültig, ein erbeutetes Verwalterkonto zerstört so nichts sofort, und
  der Inhaber kann per Anmeldung oder Link widersprechen. Wer angekündigt hat, nimmt die eigene
  Ankündigung mit `DELETE /auth/users/:id/announced` zurück (Fehlbedienung); Ankündigungen anderer
  Verwalter bleiben stehen. Sofort bleibt nur das Deaktivieren eines Nicht-Verwalters (umkehrbar) —
  `admin-takeover-db`.
- AES-GCM nur mit vollem 16-Byte-Tag: `src/infra/secret.ts` — `secret-tag-length`.
- Passwort zurücksetzen widerruft Tokens, Sitzungen und alle Passkeys und löst
  ausserdem, was ein Eindringling angelegt haben könnte: die Verknüpfung mit
  Hauptkonten über diesem Konto (der Haushalt nach oben), offene
  Haushaltseinladungen und eine ausstehende Adressänderung; die Hinweis-Mail
  nennt, was wegfiel (`setPasswordBack()` in `src/account/accounts/accounts.ts`) —
  `password-forgotten-foreign-access-db`. Der Wechsel widerruft Passkeys auf
  Wunsch der API (`passkeys_widerrufen`); die Oberfläche belegt das Häkchen vor. Hinweis-Mail bei neuem Passkey und bei
  Passwortwechsel/-rücksetzung, mit den Konten, die die Sammlung sehen —
  `passkeys-db`.
- „Passwort vergessen": ein Link je Konto und 15 Minuten, gleiche Antwort
  und Mindestdauer für bekannte und unbekannte Adressen; Links nur aus
  `APP_BASE_URL`, nie aus Kopfzeilen — `forgot-password-db`.
- Registrierung: vergebene Adresse, vergebener Name und neues Konto antworten gleich und nach
  derselben Mindestdauer (1 s, `withMinDuration` in `src/account/registration/registrationFlow.ts`);
  die Mail geht danach ohne Warten hinaus, damit die Laufzeit des Mailservers den Fall nicht
  verrät. `email_sent` heisst darum „Mail unterwegs“ — `security-across-cut-db`.
- Startpasswort des ersten Verwalters in `keys/start-password/admin.txt` (0600), neben dem
  Datenschlüssel und damit ausserhalb jeder Sicherung von `data/`; nur der Dienst `migration`
  schreibt dort, `app` und `jobs` sehen den Ordner nur lesend — `start-password-file-db`.
- Startpasswort (`must_change_password`): bis zum Wechsel nur
  `change-password`, `logout` und `POST /device/key` (der
  Geräteschlüssel der App, den der Server nur gleich nach der Anmeldung
  annimmt), sonst 403 `password_change_required`: `BEFORE_SWITCH` in
  `src/account/http/inbox.ts` — `password-required-switch-db`, `step-protection-db`.
- Benutzernamen ohne Rücksicht auf Gross-/Kleinschreibung eindeutig
  (Index, Migration 0090) — `account-create-db`.
- „Alle meine Daten löschen" löscht nur das eigene Konto, nach einer Rückfrage
  ohne Passwort — `everything-delete-household-db`.
- Mailadressen stehen im Protokoll nur maskiert — `household-join-db`.
- In Produktion kein Start mit Beispiel-`SESSION_SECRET` oder
  Beispiel-Datenbankpasswort: `server.ts`, `src/infra/configChecks.ts` (`startBans`) — `start-bans`.
- `/api/v2/startup-status` nennt Schritt und Unterstand nur angemeldet — `public-entrance-db`.

### Herkunft der Client-Adresse (1)
- `TRUST_PROXY` vertraut nur ausdrücklich genannten Adressen oder kleinen
  Netzen; Vorgabe Loopback, `docker`/`true`/Hop-Zahlen verweigern den Start:
  `src/infra/proxyTrust.ts` — `login-lock-db`, `proxy-hint`, `start-bans`.
- `compose.yaml`: festes Netz `172.28.73.0/24`; ein Reverse-Proxy bekommt
  darin eine feste Adresse, und genau die steht in `TRUST_PROXY` — `compose-hardening`.

### CSRF (2)
- Ändernde Anfragen: `Sec-Fetch-Site`, sonst `Origin`/`Referer` gegen Host
  und `APP_BASE_URL`; Cookie-Sitzung ohne Herkunft wird abgelehnt, Bearer
  ohne Cookie ausgenommen: `src/http/origin.ts` — `origin`.
- Die App antwortet nur unter dem Namen aus `APP_BASE_URL` (sonst 421
  `foreign_host`), gegen DNS-Rebinding im Klartextbetrieb; ohne
  `APP_BASE_URL` (nur mit `APP_BASE_URL_MISSING_OK=1`) unter keinem Namen. Frei
  bleiben Loopback, IP-Adressen, `/ca.crt` und die Gesundheitspfade:
  `onlyOwnHost` in `src/http/origin.ts` — `security-server-limits-db`, `origin`.
- E-Mail-Bestätigung erst per Knopf: `GET /verify` zeigt die Seite,
  `POST /auth/email-bestaetigen` bestätigt; ein Link-Scanner bestätigt nichts
  — `security-server-limits-db`.

### Zugriff auf fremde Daten (3)
- Jede Abfrage über `scopeIds()`, jedes Schreiben für ein anderes Konto über `mayWriteFor()` (Haushalt):
  `src/household/household.ts` — `entry-foreign-delete-db`, `vouchers-db`, `pdf-jobs-db`.
- Uploads nur für Besitzer und Hauptkonto: `routes/dataFiles.ts` — `media-auth`, `files-inbound-lock-db`.
- Kaufpreis umhängen: Eine fremde Erfassungs-ID antwortet wie eine fehlende
  (404 `purchase_price_not_found`), kein Orakel für vergebene IDs:
  `moveSource()` in `src/household/household.ts` — `security-server-limits-db`.
- Set-, Teile- und Figurenbilder (`/images/…`) sind Katalog: jedes angemeldete Konto und jeder
  Gast bekommt sie, ebenso `image_local` in Katalog, `/sets/info` und `/sets/barcode` (seit 0105
  zeigt die Katalogsuche Set-Bilder allen; `imageReleased()` in `src/images/imageScope.ts` prüft nur
  den Pfad). Im Blickfeld bleiben Anleitungen (`/data/instructions/…` nur zu Sets im Bestand des
  Haushalts, fremd und fehlend antworten gleich mit 404: `instructionReleased()` —
  `idor-matrix-db`) und fremde Erfassungszeilen (`rb_sets.source = 'api'`: Platzhalter oder für ein
  Konto nachgeladene Sets, die die Rebrickable-CSV nicht kennt): `/sets/info`, Katalogliste,
  Jahresverteilung und Katalogdetail antworten für sie wie für eine nie erfasste Nummer; nur der
  Haushalt, der das Set hält, sieht sie (`setInfoForAccount()` in `src/sets/content.ts`,
  `catalogWhere()` in `src/catalog/repository/catalogSearch.ts`) — `catalog-capture-rows-db`.
- Teile-Import (`POST /sets/:setNumber/parts`) nur für Sets im Blickfeld, für
  deren Besitzer: `routes/api/sets.ts` — `parts-import-ownership-db`.
- Die Haushaltswährung stellt nur das Hauptkonto (Unterkonto: 403
  `currency_main_account_only`) und nur für seinen Haushalt abwärts; hängt ein
  Unterkonto auch an einem fremden Hauptkonto mit anderer Währung: 409
  `currency_shared_sub_account`: `src/settings/userSetting.ts` — `household-currency-db`.
- Gutscheine nie über den Haushalt, auch nicht für Verwalter — `vouchers-db`.
- Datenbankrechte nach Rolle (Migration 0117, `postgres/app-role.sh`): Die
  Laufzeitrolle schreibt in `users` nur Vor- und Nachname und liest
  `global_settings` nur; Passwort, Verwalterrecht, Adresse, Links,
  Sitzungsversion und globale Einstellungen schreibt nur die Systemrolle.
  `verwaltungsprotokoll` ist für beide nur anfügbar, aufgeräumt wird über eine
  Funktion der Eigentümerin mit fester Frist. Gutscheine und Idempotenzeinträge
  sieht nur das eigene Konto (0118) — `db-role-db`, `rows-protection-db`.

### Gemeinsame Daten (3)
- Bildcache nur aus geprüften Katalogadressen, nie aus Angaben des Clients
  (`imagesFromCatalog()`): `src/instructions/pdf/pdfGeneration.ts`, `src/catalogSync/imageFollowUp.ts` —
  `image-cache-source-db`.
- Setnummer für den Bild-Job nur aus einer reinen Rebrickable-Setadresse:
  `routes/imgProxy.ts` — `image-cache-source-db`.
- Geteilte Anleitungen ersetzen (löschen und neu holen) nur der Verwalter;
  wer das Set hat, holt nur fehlende, einmal je Set und Tag:
  `routes/api/setsInstructions.ts` — `step-protection-db`.

### Uploads (4)
- Typ aus dem Inhalt, Endung aus dem MIME-Typ, Name zufällig, Kontingent je
  Konto: `routes/api/sets.ts`, `src/http/fileUpload.ts` — `upload-limits-db`.
- Kontingent je Konto und Gesamtgrenze auch bei gleichzeitigen Uploads: Jede Zeile, der eine Datei
  gehört, trägt deren Grösse (`instructions.file_bytes`, `vouchers.pdf_bytes`, Migration 0252), in
  derselben Transaktion wie die Zeile; die Gesamtgrenze liest `upload_bytes_total()`. `reserveUpload()`
  liest diese Summen, prüft sie samt offenen Buchungen und bucht die Grösse ohne weiteres Warten vor
  dem Schreiben; kein Ordner wird gelesen, und Uploads verschiedener Konten warten nicht aufeinander.
  Die Buchung endet mit der Antwort. Zeilen von vor 0252 misst die stündliche Aufräumarbeit nach. Ohne `Content-Length` bucht die Route ihre
  Höchstgrösse. Anleitungen prüfen nach dem Schreiben erneut und löschen bei Überschreitung, das
  deckt auch eine zweite Web-Instanz; bei Gutschein-PDFs (höchstens 2 MB) bleibt zwischen zwei
  Instanzen ein Rest von einer Datei — `upload-reservation`, `instruction-upload-db`.
- Gleichzeitig je Konto höchstens 2 Uploads, ein Gutschein-PDF und 6 Ereignisströme, über alle
  Web-Prozesse: Jeder Platz ist ein Advisory Lock auf einer eigenen Verbindung je Prozess
  (`src/http/accountLimit.ts`); ein abgestürzter Prozess gibt seine Plätze mit der Verbindung frei —
  `upload-limit-db`, `account-slots-shared-db`.
- Die API liest nur JSON-Rümpfe (kein `urlencoded`-Parser): Ein Formular einer fremden Seite, das ohne
  CORS-Vorabfrage abgeschickt werden kann, kommt als leerer Rumpf an (400) —
  `form-body-ignored-db`.
- Gutschein-PDF höchstens 2 MB, gelesen und exportiert in einem eigenen Prozess (`src/vouchers/pdfProcess.ts`:
  ohne Geheimnisse, mit Speicher- und Zeitgrenze), Entpackgrenze im Decoder von pdf-lib: `src/vouchers/pdfLimits.ts` —
  `voucher-pdf-bomb-db`.
- Gutschein-PDFs verschlüsselt, Konto löschen entfernt Uploads und
  Gutscheine: `src/vouchers/voucherFiles.ts` — `account-files-db`.

### Abrufe nach aussen (SSRF, 5)
- Die Guthaben-Abfrage bei lego.com geht über `src/infra/fetch.ts`: nur
  `www.lego.com`, auch nach einer Umleitung; ein POST folgt keiner; Antworten
  höchstens 4 MB (Seite) bzw. 512 KB (Abfrage), 20 s — `balance-lookup-paths`, `redirects`.
- Ein Weg nach draussen: `src/infra/fetch.ts` (`fetchHttps()`, `openHttps()`).
  Nur https, Host-Liste für Start und jeden Sprung, relative `Location`
  aufgelöst, höchstens 5 Umleitungen, Byte-Grenze (angesagt und gezählt),
  Gesamtfrist, `Authorization`/`Cookie` fallen bei Hostwechsel weg; jeder
  Fehler wird Ablehnung, kein Wurf im Antwort-Rückruf. Fehlertexte ohne
  Anfrageteil (dort stehen API-Schlüssel), fremder Antworttext nur gekürzt
  im Protokoll — `fetch-helper` (echter TLS-Server), `redirects` (niemand
  sonst ruft `https.get`/`fetch`), `download-limits`, `img-proxy-size`.
  Hosts exakt (Unterdomänen nur über `*.`-Eintrag, nur bei `lego.com`), nur
  Standardport, keine Userinfo: `hostAllowed()` in `src/infra/foreignAddresses.ts` — `redirects`.
  Ausgenommen sind nur `scripts/ops/loadtest.js` und `scripts/checks/check-api-contract.js`,
  die von der Kommandozeile den eigenen Server rufen.
- Bild-Proxy: Cache-Schlüssel ohne Zeitstempel im Anfrageteil, CDN-Abrufe je
  Konto gedrosselt (`IMAGE_FETCHES_PER_MINUTE`), Cache gedeckelt
  (`IMAGE_CACHE_MAX_MB`), Antworten `Cache-Control: private`:
  `routes/imgProxy.ts`, `src/images/imgCacheServe.ts` — `image-proxy-cap`.
  Hinaus geht nur ein Bildtyp aus einer Liste (JPEG, PNG, GIF, WebP, AVIF),
  nie der rohe Kopf des CDN; sonst JPEG (`imageType()`) —
  `image-proxy-cap`. Jede Antwort des Proxys trägt wie hochgeladene Dateien
  `Content-Security-Policy: sandbox; default-src 'none'` statt der App-CSP
  (`routes/imgProxy.ts`) — `guest-image-proxy-db`.
- Nummern als kodiertes Pfadsegment (`pathSegment()`) — `foreign-paths-db`.
- Der Brickset-Schlüssel geht als Formularfeld eines POST, nie in der Adresse, die Proxys und
  Zugriffsprotokolle festhalten: `clients/brickset.ts` — `clients-brickset`.

### Eingaben (2, 3)
- Teileliste des PDF-Auftrags nach Schema (`PdfInput`): höchstens 5000
  Posten, Feldlängen, Menge 1–9999; nur bekannte Felder gehen in den Auftrag
  — `pdf-jobs-db`.
- Rumpf und Abfrage im Betrieb gegen den API-Vertrag, unmittelbar vor der
  Route (`checkInput()` in `src/http/contractRouter.ts`): falscher Typ,
  zu langer Text oder wiederholter Abfrageparameter ergeben 400
  `input_invalid` — `input-contract-db`. Routen ohne `input` im
  Vertrag prüfen selbst (`src/contract/input.ts`).
- Vor-/Nachname ohne Steuerzeichen und Webadressen (`nameValid()`). Mails an
  unbestätigte Adressen (Bestätigung, Rücksetzen, „Name vergeben“) grüssen
  ohne Namen; die Konsole zeigt nur den vom Absender übergebenen Link:
  `src/mail/transport.ts`, `src/mail/mailer.ts` — `mail-foreign-text-db`, `mail-link-console`.

### Ausgabe und Kopfzeilen (2)
- CSP ohne Inline-Skripte, `X-Frame-Options`, `nosniff`, HSTS nur bei
  `req.secure` (also hinter dem vertrauten Proxy), nicht nach einem rohen
  `X-Forwarded-Proto`: `securityHeaders()` in `startup/app.ts` — `hsts`, `csp-report`, `styles-csp-browser`, `frontend-escaping`.
  `includeSubDomains` nur mit `HSTS_INCLUDE_SUBDOMAINS=1` (Vorgabe aus): Andere Namen
  unter derselben Domain sprechen im Heimnetz oft noch http — `hsts`. Empfohlen für eine
  öffentliche eigene Domain: `HSTS_INCLUDE_SUBDOMAINS=1` und `HSTS_PRELOAD=1` (`preload`,
  danach Eintrag auf hstspreload.org); `HSTS_PRELOAD` ohne die Subdomains oder mit weniger als
  einem Jahr verweigert der Start. Caddy setzt dieselbe Zeile auf seine eigenen Antworten
  (413, 404 für `/metrics`, 502), dazu eine CSP `default-src 'none'`, die nichts erlaubt.
- Bilder: kein Decoder nimmt mehr als 40 MP. sharp mit `limitInputPixels` (auch für
  Formate, die die Kopfprüfung nicht kennt), Jimp nur nach der Kopfprüfung
  (`src/images/imageGuard.ts`, `src/images/thumbs.ts`) — `image-pixel-limit`.
- Ströme und Sammelberichte (Erfassungsstrom, CSV-/XML-Importe) melden
  Fachfehler mit Code, alles andere als `internal_error`; der Text steht nur
  im Protokoll: `publicError()` in `src/infra/error.ts` — `route-error-responses`.
- 4xx ohne Code nennen nie den Text einer Bibliothek (Parser, Dateipfad,
  zlib), sondern `request_invalid`, `not_found` oder
  `request_too_large`; eigene Sätze tragen die Klasse `Meldung`:
  `handleRouteError` — `security-server-limits-db`.
- Aktions-Dispatcher kein Skript-Gadget: kein `mouseenter`, je Ereignis nur
  die genutzten Handler, kein Rückfall auf `window`; Löschen, Konto, Tokens
  und Verwaltung nur von Elementen aus dem Markup beim Laden oder aus
  Vorlagen mit `echt()` (Zufallsmarke je Seitenladung):
  `public/js/generic/actions.js`, `public/js/core/registry.js` — `actions-protection`.
- Keine Fassung nach aussen: Die Seitenhülle (`/`, Anmeldeseite) nennt weder Fassung noch Bau,
  `GET /api/v2/health` nennt `release` nur angemeldeten Verwaltern (die Seite „Mehr“ holt sie
  dort); anonym bleibt nur `status`. Wer die Fassung kennt, weiss, welche bekannten Lücken er
  probieren kann — `start-page-renderer-db`.

### Protokoll und Kontingente
- Guthaben-Abfrage bei lego.com: zuerst höchstens 20 je Konto und Stunde
  (429 `too_many_requests`), dann eine je 30 s über alle
  Konten; die Pause nach dem Bot-Schutz löst nur eine Abfrage aus, die beide
  Grenzen passiert hat: `src/vouchers/balanceThrottle.ts` —
  `voucher-remove-empty-db`.
- `X-Request-Id` nur aus `[A-Za-z0-9._:-]{1,64}`, sonst eigene Kennung;
  Caddy setzt je Anfrage eine neue: `src/infra/log.ts` — `log`.
- Fremdkontingent: je Nicht-Verwalter ein Viertel, alle zusammen die Hälfte;
  Aufträge zählen beim Konto, das sie eingestellt hat:
  `src/externalSources/apiQuota.ts`, `src/jobQueue/jobs.ts`.
- Je Zieladresse (gehasht, `name+tag@` zählt als `name@`): Registrierung 3/h (429),
  „Passwort vergessen“ 3/h (still keine Mail): `src/account/credentials/targetThrottle.ts` —
  `mail-foreign-text-db`, `security-across-cut-db`.
- Registrierung mit vergebenem Benutzernamen: Die Antwort gleicht der eines neuen
  Kontos, die Mail „Name vergeben“ geht an die angegebene Adresse. Das ist die
  eine Rückmeldung, die einem Fremden etwas über andere Konten sagt, und lässt
  sich nicht ganz vermeiden (wer einen freien Namen registriert, weiss auch, dass
  er frei war). Neben 5/h je Absender und 3/h je Zieladresse gehen darum
  serverweit höchstens 10<!-- = NAME_TAKEN_MAILS_PER_HOUR --> solche Mails je Stunde
  hinaus; darüber bleibt die Mail still aus, die Antwort bleibt gleich, und das
  Protokoll meldet `name_taken_budget_exhausted`: `src/account/registration/registrationFlow.ts`
  — `security-across-cut-db`.
- Prüfung eines Haushaltscodes (`redeem/pruefen`) 30/h je Konto —
  `household-join-db`.
- Ein Haushaltscode verbindet genau ein Konto: Einlösen, Währungsprüfung und Verknüpfung laufen in einer
  Transaktion unter der Haushaltssperre; von zwei gleichzeitigen Beitritten gewinnt einer, eine Ablehnung
  lässt den Code gültig, und ein verbrauchter Code antwortet wie ein unbekannter — `household-db`,
  `household-join-db`.
- Jede angemeldete Anfrage zählt in ein Budget je Konto: 1200<!-- = BUDGET --> Einheiten je
  5 Minuten, ein Leseaufruf 1, ein Abruf bei einem Dienst ohne Tageskontingent 5, ein
  Auftragsstart (PDF, Import, Export) 25 und zusätzlich höchstens 20<!-- = JOB_BUDGET -->
  Aufträge je Fenster; 429 `too_many_requests` mit `Retry-After`: `src/http/apiThrottle.ts`,
  gezählt in der Datenbank (`api_budget`), damit alle Web-Prozesse dasselbe Budget sehen —
  `rate-limit-shared-db`.
- Gäste einer Freigabe haben kein Konto: Ihre Anfragen zählen in ein Budget je Freigabe,
  300<!-- = GUEST_BUDGET --> Anfragen je 5 Minuten für alle Gastsitzungen zusammen, für die
  Wertkurve der Finanzen (`/share/finances/overview`, `/share/finances`) zusätzlich
  30<!-- = GUEST_FINANCES_BUDGET -->; ein Gang durch alle Ansichten und Dialoge braucht weniger als
  ein Viertel davon (`share-guest-readonly-browser`); ihre Bildabrufe zählen unter
  der Freigabe, nicht im Bildkontingent des Besitzers: `src/shares/guestBudget.ts` —
  `guest-budget-db`, `image-proxy-guest-budget`.
- `GET /api/v2/setup/state` ist ohne Anmeldung erreichbar und nennt nur
  Schalter (Datenbank, APP_BASE_URL, TLS, CA, Konto, Rebrickable), den
  Fingerabdruck der CA und den Download; Konten und Schlüssel stehen nicht
  darin, nach `einrichtung_erledigt` nur noch „erledigt“. Ohne Verwaltersitzung
  fehlen die Basis-URL und das Startpasswort („Konto“ heisst dann nur „es gibt
  eines“): `src/profile/setupStatus.ts`.
- Bestätigungslink: Vor dem Einlösen nennt `POST /auth/email-bestaetigen/vorschau`
  nur den Benutzernamen des Kontos (30/h je Adresse), die Seite und ihr Knopf
  nennen ihn; nennen mehrere offene Registrierungen die Adresse, verweist die
  Mail ohne Namen darauf — `email-new-db`, `email-confirm-browser`,
  `mail-foreign-text-db`.
- Datenexport (`GET /settings/export/data`): einer je Konto (429) und zwei auf der Instanz
  (503 mit `Retry-After`); das Archiv entsteht in einer kurzen Transaktion als Datei in
  `data/export-tmp` und geht danach ohne Datenbankverbindung hinaus, höchstens 10 Minuten
  lang: `src/management/dataExport.ts`, `src/http/accountLimit.ts` — `data-export-zip-db`.
- Teile-Import 30/h je Konto, leere Rebrickable-Antworten 10 min gemerkt;
  Währungswechsel 5/h je Konto (jeder zieht den Preislauf vor).
- Rumpf höchstens 256 KB, nur der PDF-Auftrag 4 MB (pfadgenau vor dem
  allgemeinen Parser): `server.ts` — `upload-limits-db`.

### Ruhende Daten
- Der Fingerabdruck eines `Idempotency-Key` enthält keine Passwort-, Code-,
  PIN- oder Schlüsselfelder und ist ein HMAC mit eigenem Teilschlüssel des
  Datenschlüssels — `idempotency-secret-db`.
- Geheimnisse und Gutschein-PDFs mit dem Datenschlüssel: `src/infra/secret.ts`
  — `secrets-encrypted-db`, `account-files-db`. Fehlt der Schlüssel, legt der Start
  einen neuen nur für eine Datenbank an, die noch keinen hatte (Marke `data_key_in_use`
  in `run_state`); sonst verweigert er den Start, statt alle Geheimnisse still
  unlesbar zu machen (`prepareDataKey` in `startup/database.ts`) — `data-key-missing-db`.
- Mail-Links ohne Token in den Protokollen: `src/mail/transport.ts`.
- Aufbewahrung von Adressen in `rate_limit_attempts` (Anmeldebremsen,
  `src/account/credentials/loginLimiter.ts`): Die Zeilen `login|<Adresse>|<Name>`
  und `login-adresse|<Adresse>` tragen seit Dezember 2026 statt der IP (IPv6 als /64)
  deren HMAC (`addressDigest`, wie die Freigabe), den Namen ebenfalls nur als HMAC, und
  werden nach einem Tag aufgeräumt; ältere Zeilen mit Klartext laufen nach ihrem Fenster
  von 15 Minuten aus — `login-lock-db`. `login-bekannt|…` (Vorrang
  bekannter Anmeldungen, 30 Tage) und `login-erfolg|…` (1 Tag) tragen statt der
  IP deren HMAC mit eigenem Teilschlüssel des Datenschlüssels, Konten stehen
  als `konto:<id>` oder als HMAC des Namens. Seit „bekannt“ am Geräte-Cookie hängt,
  heissen sie `login-known-device|…` und `login-device-success|…` und tragen das HMAC
  des Gerätegeheimnisses, nie das Geheimnis oder die Adresse — `login-known-device-db`.
  Die alten Zeilen räumt die Bereinigung ab; jeder Browser verliert den Vorrang
  einmal bis zur nächsten erfolgreichen Anmeldung.

### Lieferkette (5)
- Actions per Commit-SHA, Images per Digest — zizmor (`security.yml`), `compose-hardening`.
  Dependabot schlägt neue Fassungen vor: Actions, Dockerfiles (auch
  `Dockerfile.caddy`) und die Dienste in `compose.yaml` (`docker-compose`), npm und Gradle
  (`.github/dependabot.yml`), npm und Gradle frühestens drei Tage nach
  Erscheinen, Basis-Images nach zwei (`cooldown`). `image-updates.yml` übernimmt einen Basis-Image-PR nur dann selbst,
  wenn jeder Commit als der von Dependabot signiert und einen Tag alt ist und alle Prüfungen grün sind.
- Die Workflows selbst prüft zizmor (Job `zizmor` in `security.yml`, per Hash von PyPI,
  offline, rot ab „low“): Einschleusen über `${{ }}`, Zugangsdaten im Checkout,
  gefährliche Auslöser, `secrets: inherit`. Ausnahmen stehen mit Grund auf ihrer Zeile
  (`# zizmor: ignore[…]`) oder in `.github/zizmor.yml`; der Signierer bekommt keine
  Secrets mehr durchgereicht, er liest seine Schlüssel nur aus den Environments —
  `.github/scripts/release-guard.js`, `tools/release-paths.test.js` (App).
- `npm ci --ignore-scripts` aus dem Lockfile (Dockerfile, CI); Install-Skripte
  nur gezielt für die Pakete, die eines haben (`npm rebuild esbuild`) —
  `dockerfile`. `npm audit --omit=dev` ist rot ab `moderate` (web-ci.yml) —
  `build-tooling`.
- Images mit Herkunft (SLSA-Provenance `mode=max`) und Stückliste (BuildKit
  mit per Digest festem Scanner; npm als CycloneDX) am Image, dazu
  `actions/attest-build-provenance` und `actions/attest-sbom` am signierten
  Digest; prüfen mit `cosign verify` und `gh attestation verify` (README) —
  `.github/scripts/release-guard.js`. Das Caddy-Image (`addict85/brickinventory-caddy`) läuft durch
  dieselben Schritte (Bau ohne Cache, Trivy vor der Signatur, cosign keyless,
  Provenance, Stückliste aus Trivy); compose.yaml nimmt es nur als geprüften
  Digest (`CADDY_IMAGE`, `scripts/ops/check-image.sh`) — `workflow-signature`,
  `image-check`.
- Der Test-Schlüssel `Web-App/test/fixtures/fetch-test.key` (mit
  `fetch-test.crt`, selbstsigniert, `CN=abruf-test`, SHA-256
  `25:B4:03:BD:C0:2F:3B:87:7B:DC:7F:B6:69:4D:C3:AF:FE:79:C1:42:C9:CE:DD:1E:C1:B2:6C:EF:F7:96:B3:BC`)
  steht seit Commit `227229e` öffentlich in der Historie. Er war nie
  produktiv: Nur Tests (`fetch-helper`)
  starten damit einen HTTPS-Server auf `127.0.0.1` und reichen das Zertifikat
  ihrem eigenen Client als `ca` — kein Image, kein Truststore, keine
  Konfiguration enthält es. Trotz der Namen im Zertifikat (`localhost`,
  `cdn.rebrickable.com`, `example.org`) ist es öffentlich und darf nirgends
  als vertrauenswürdig eingetragen werden; ein Gerät, das es zeigt, wird
  getäuscht. Die Historie bleibt unverändert.
- PDF.js lädt ohne eval (`isEvalSupported: false`) und ohne Skripte im PDF;
  die ausgelieferten Dateien enthalten weder `eval(` noch `new Function(` —
  `pdf-zoom`.
- PDF.js als `pdfjs-dist` mit exakter Fassung; `public/vendor/pdfjs/` ist eine
  beim Bauen geschriebene, byte-gleiche Kopie. Als
  devDependency fehlt es in `npm audit --omit=dev`; web-ci.yml prüft es
  deshalb zusätzlich im vollen `npm audit`.
- Build-Kontext ohne `.env`, `backups/`, `keys/`, `schluessel/`, `data/` — `dockerfile`.
- `app` und `jobs` laufen als `brickinv` ohne Capability; `./data` richtet
  vorher der Dienst `data-permissions` (`data-permissions.sh`) als root ein, ohne Netz
  und mit nur `./data` eingehängt. Er ändert als root nur `/app/data` selbst
  (`chown -h`), legt Unterordner und Marke als `brickinv` an, und der
  Reparaturschritt (`find -xdev … -exec chown -h`) folgt keinem Symlink des
  Dienstes und bleibt im Datenträger — `entrypoint-start`, `compose-hardening`.
- `docker-publish.yml`: Ein Image entsteht nur aus einem Commit mit grüner
  CI, auch beim Handstart (nur `main`, grüner Lauf von `web-ci.yml` auf genau
  diesem Commit, sonst Abbruch); Hochladen und Signieren laufen in der
  Umgebung `docker-hub` mit Freigabe. Der Tag beim Handstart nur über `env`
  und in Docker-Tag-Form — `workflow-tag`.
- Checkouts ohne gespeicherte Zugangsdaten (`persist-credentials: false`),
  ausser in den zwei Jobs, die einen Zweig pushen — zizmor (`security.yml`).
- `su-exec` im Laufzeit-Image mit fester Fassung — `dockerfile`.
- `.github/workflows/security.yml`: CodeQL (TypeScript, Kotlin), Trivy
  (Abhängigkeiten, Image), ZAP gegen den Produktionsserver: Baseline ohne und mit Anmeldung
  (Sitzungs-Cookie), API-Lauf mit App-Token. Die
  fremden Images aus `compose.yaml` (Postgres) liest der Lauf aus der Datei
  und prüft sie mit Trivy; eine behebbare Lücke ab high ist rot, ausser sie
  steht mit Ablaufdatum in `.github/trivy-operation.yaml`. Caddy entsteht aus
  `Dockerfile.caddy`; der Job `trivy-own-build` prüft das Ergebnis ohne
  Ausnahmen. Ein Digest, der hinter seinem Tag zurückliegt, wird gemeldet —
  `.github/scripts/release-guard.js`, `compose-operation`.
- Abhängigkeiten der App: Der Job `android-dependencies` schreibt die Gradle-Lockfiles
  (`tools/dependency-locking.init.gradle`) und prüft sie mit Trivy; er ist die Bedingung
  vor dem Signieren (`security-green.sh`). Der Job `osv-scanner` prüft dieselben Lockfiles,
  `settings-gradle.lockfile` und `Web-App/package-lock.json` zusätzlich gegen die
  OSV-Datenbank (GitHub-Advisories); Ausnahmen mit Grund und Ablauf in
  `.github/osv-scanner.toml`. Beide haben eine Gegenprobe (log4j-core 2.14.1), die rot
  sein muss, sonst ist der Lauf rot.
- `docker-publish.yml` baut ohne Cache (`no-cache: true`): Den GHA-Cache auf
  `main` beschreibt auch die CI mit allen Entwicklungspaketen. Vor `cosign
  sign` prüft Trivy den veröffentlichten Digest; `web-ci.yml` prüft nach
  `npm ci` die Registry-Signaturen (`npm audit signatures`).

### Freigaben zum Ansehen (5)

Ablauf und API: `docs/sharing.md`. Code: `src/shares/`, Migration `0156-shares.sql`.

- **Zwei Faktoren für den ersten Zugriff je Gerät**: Link (32 Zufallsbytes, nur im Fragment, also
  nicht in Server- und Proxy-Protokollen) und ein Code an die eingeladene Adresse (8 Ziffern,
  15 Minuten, fünf Versuche). Ein weitergeleiteter Link allein öffnet nichts. Gespeichert sind nur
  SHA-256 von Token, Code (mit der Freigabe-ID) und Gastsitzung; der Code-Vergleich läuft in
  konstanter Zeit, Token und Sitzung werden über ihren Hash gesucht.
- **GET verbraucht nichts**: Die Landeseite (`GET /share`) und jeder Mail-Scanner lösen weder
  Code noch Sitzung aus; das tut nur `POST /api/v2/share/open`. Die Antwort sagt für einen
  unbekannten Token dasselbe wie für einen gültigen.
- **Drosseln**: Code anfordern 20/h je Adresse und 5/h je Freigabe (kein Fluten des Postfachs über
  einen weitergeleiteten Link), Bestätigen 30/h je Adresse (`src/throttle`, `rate_limit_attempts`).
  Einladungsmails (Anlegen und „Erneut senden“ zusammen) 10/h und 30/Tag je Konto, „Erneut senden“
  zusätzlich 3/Tag je Freigabe; sonst wäre der Mailserver ein Relais an frei gewählte Adressen
  (429 `too_many_requests`, `src/shares/owner.ts` — `shares-db`).
- **Namen in der Einladung**: Der Name des Gasts und der angezeigte eigene Name stehen in Betreff und
  Text der Mail; für beide gilt die Regel der Gerätenamen (`devicesNameValid()`: keine Adressen,
  Domains, Anführungszeichen), sonst 400 `share_name_invalid` bzw. `share_owner_name_invalid`. Ohne
  eigenen Namen nimmt der Server den Benutzernamen, Punkte darin als Leerzeichen — `shares-db`.
- **Dauerhafter Zugang des Kontos**: Anlegen und Verlängern verlangen den Step-up-Beweis (Sitzung und
  App-Token gleich), danach meldet eine Mail an den Inhaber die Freigabe mit „Das war ich nicht –
  Konto sperren“. Sperrlink, Passwortwechsel, „Passwort vergessen“, Deaktivieren und die übrigen
  Wege von `endAccesses()` widerrufen alle Freigaben — `share-lasting-access-db`.
- **Nur lesen, in der Datenbank**: Die Gastrouten setzen keinen Kontorahmen; jede Transaktion legt
  die Gastsitzung vor (`prove_share()`), die Funktion prüft Sitzung, Widerruf, Ablauf, Leerlauf
  (30 Tage) und aktives Besitzerkonto; dieselbe Prüfung des Besitzerkontos macht die Gastprüfung der
  App vorher und antwortet 410 `share_revoked` statt leerer Listen (`share-lasting-access-db`). `row_security_account()` bleibt dabei leer, also greift
  keine Schreibregel; nur die Regeln `share_read` (`FOR SELECT`) öffnen die Zeilen des Besitzers,
  je Bereich (`row_security_share_owner()`), dazu von `user_settings` nur Währung und
  Preisführer, dazu für „Sets“ die eigenen Anleitungen (`instructions`, Migration 0158). Gutscheine,
  Lagerorte, Preisalarme, Zugangsdaten, Haushalt und
  `users` haben keine solche Regel. `prove_account()` löscht einen Freigabe-Nachweis und
  umgekehrt; die Prüfung vor dem COMMIT verlangt genau die nachgewiesene Freigabe.
- **Spalten maskiert, in der Datenbank** (Migration 0157): Sets, Teile, Figuren, ihre Käufe und
  die Teileübersicht liest ein Gast nur über die Views im Schema `guest_read` (gleiche Namen,
  zuerst im `search_path` der Gasttransaktion). Dort sind Lagerort immer und Kaufpreise ohne
  „Kaufpreise zeigen“ `NULL`, ebenso Kauftag und Erfassungszeit der Käufe (`day`, `created_at`,
  Migration 0159); Menge, Zustand und Währung bleiben, die Anzahl je Eintrag braucht sie; die Basistabellen haben für diese Tabellen keine Regel
  `share_read` mehr. Nur die Laufzeitrolle darf die Views lesen, schreiben niemand (Rechte in
  `postgres/app-role.sh`, dazu ein Trigger, der jeden Schreibversuch abweist — `shares-db`).
- **Eigene Projektionen**: Jeder Bereich hat eigene Felder (`src/shares/views/views.ts`,
  `viewsFinances.ts`), in der Form der Besitzerrouten, aber Feld für Feld benannt: keine Lagerorte,
  Notizen, Bezugsquellen, Preisalarme, Gutscheine, Konten- oder Haushaltsdaten; Kaufpreise, Käufe
  und ihre Tage, Einstand und Gewinn nur mit „Kaufpreise zeigen“. Ob der Besitzer ein Set der
  Merkliste hat, nur wenn die Freigabe seine Sets zeigt. Der Katalogblock eines gewünschten Sets
  kommt aus den Tabellen des Servers, ohne Abfrage bei BrickLink und ohne Bild-Download.
  Eine Freigabe zeigt nur das eigene Konto, keine Unterkonten (`guest-views-db`).
- **Besitzerrouten bleiben zu**: Die Gastseite zeigt die Ansichten des Besitzers, aber jede
  Leseanfrage geht über eine Tabelle zu einer Gastroute (`public/js/generic/guest-api.js`); jede
  andere Anfrage und jedes Schreiben beantwortet die Seite selbst mit 403, ohne Anfrage
  (`generic/api-raw.js`). Was schreibt (die Regel des Offline-Sperrens, `writes()`) und jeder Bereich
  `[data-owner-only]` ist ausgeblendet, auch was später gezeichnet wird (`generic/read-only.js`) —
  `share-guest-readonly-browser`. Ein Gastlesen stösst nichts für den Besitzer an: keinen
  Preisauftrag, keine Teileübersicht, keine BrickLink-Nummern (`guestReading()` in
  `src/infra/accountContext.ts`).
- **Sofortiges Ende**: Widerruf löscht Gastsitzungen und Code; Ablauf und Widerruf antworten bei
  der nächsten Anfrage mit 410, eine unbekannte Sitzung mit 401.
- **Bild-Proxy nur für Bilder der Freigabe**: Jede erfolgreiche Antwort einer Gastroute wird vor dem
  Versand nach Bildadressen durchsucht (CDN-Adresse oder Proxy-Pfad); ihr Schlüssel (der
  Cache-Schlüssel des Proxys) kommt in `share_image_grants` (Migration 0160, je Freigabe, fällt mit
  ihr). `/api/v2/img-proxy` mit Gastsitzung liefert nur solche Adressen, jede andere ist 403. Die
  Regel folgt den Antworten statt einer Liste von Bildspalten: Ein neues Feld einer Gastprojektion
  ist so ohne zweite Liste abgedeckt. Lokale Bilder (`/images/…`) bleiben Katalog
  (`src/shares/imageGrants.ts`, `loginOrGuest(…, { proxy: true })` — `guest-image-proxy-db`).
- **Zugriffsprotokoll**: Es behält je Freigabe und Ereignis die 50 neuesten Einträge; „geöffnet“
  schreibt `GET /share/info` höchstens einmal je Gastsitzung und Stunde (nur wenn die Anfrage die
  Sitzung erneuert). Der Besitzer sieht die zehn neuesten Anmeldeereignisse (Code verschickt,
  Gerät bestätigt) und daneben die zehn neuesten Öffnungen: Wiederholtes Öffnen verdrängt die
  Bestätigung eines neuen Geräts nicht — `shares-db`.
- **Browser**: Cookie `__Host-bim.share` (httpOnly, SameSite=Strict, Secure, endet mit der
  Freigabe, Gastgeheimnis mit dem Datenschlüssel verschlüsselt — `shares-db`); er zählt für die Herkunftsprüfung wie die Sitzung. Die Gastseite ist eine eigene
  Seite (`views/share.html`, `<html data-guest>`) aus den Vorlagen der App ohne deren schreibende
  Bedienelemente, ohne Inline-Skript (CSP und Trusted Types wie die App), mit
  `Referrer-Policy: no-referrer`; der Token verlässt die Adresszeile beim Laden.
- **App**: `Authorization: Share <guest_token>`; die Übergabe aus dem Browser nennt das Paket der
  App fest (`intent://share/<host>?h=…#Intent;scheme=brickinventory;package=ch.brickinventoryapp`),
  damit keine andere App den Link bekommt. Eigenes Schema statt `https`: ein https-Filter müsste
  jeden Host annehmen. Weil eine andere App das Schema trotzdem anmelden kann, steht im App-Link
  kein Token, sondern ein versiegelter Verweis, den der Server nur einmal und zwei Minuten lang
  gegen den Token tauscht (`src/shares/handoff.ts`); die Freigabe gehört danach dem ersten Gerät,
  das ihren Code bestätigt (`share_bound_elsewhere`). Die App prüft Host (ohne userinfo), Port und Token-Form und spricht nur `https`;
  mit `fp` pinnt sie die Wurzel wie bei der QR-Kopplung, sonst gilt das Systemvertrauen, und ein Name, der
  auf eine private, Loopback- oder Link-Local-Adresse auflöst, wird abgelehnt (`PublicOnlyDns`).
  Ein Link wählt seinen Server frei und kann über einer laufenden Kontositzung ankommen: Ist der
  Host weder der eigene Server des Kontos noch der einer gespeicherten Freigabe noch schon
  bestätigt, nennt der Code-Schritt ihn zuerst als «Fremder Server» und schickt nichts vor dem Ja
  (`ForeignHostTest`, `ForeignHostsTest`, `Android-App/docs/APP-LINKS.md`).
- **Anleitungen**: Ein Gast mit „Sets“ sieht zu einem gezeigten Set dieselben Anleitungen wie der
  Besitzer: die Katalog-Anleitungen (`shared_instructions`) über
  `GET /api/v2/share/sets/:setNumber/instructions/:id`, die eigenen (Tabelle `instructions`,
  Regel `share_read` nur für „Sets“) über `GET /api/v2/share/sets/:setNumber/uploads/:id`. Jede
  Route nimmt nur eine Zeile ihrer Tabelle zu einem Set, das die Freigabe zeigt, und nur die Datei,
  die diese Zeile nennt (unter `data/instructions/` bzw. `data/uploads/`, über `safeDataPath`), als
  Anhang mit `sandbox`-CSP wie beim Besitzer. Unter `data/uploads/` liegen nur eigene Anleitungen;
  Gutscheine liegen verschlüsselt unter `data/vouchers/` und erreicht keine Gastroute. Range-Anfragen des PDF-Betrachters zählen nicht gegen das Gastbudget,
  die erste Anfrage einer Datei schon (`guest-instructions-db`).
- **Ohne Mailserver keine Freigabe**: Der Code hätte keinen zweiten Weg zum Gast.
- Tests: `shares-db` (Ablauf, Drosseln, Ansichten, Isolation in der Datenbank, nur lesen),
  `guest-views-db` (jede Gastroute gegen markierte Daten des Besitzers), `guest-instructions-db`
  (Anleitungen), `shares-browser` (Gastseite, Übergabe an die App, Besitzerseite),
  `share-guest-readonly-browser` (nichts Schreibendes, nur Gastrouten),
  `share-guest-parity-browser` (dieselben lesenden Bedienelemente wie beim Besitzer).

## Betrieb

- **Ratenbegrenzung am Rand:** Caddy (mit `caddy-ratelimit` aus `Dockerfile.caddy`) lässt je
  Client-Adresse höchstens 120 Anfragen in der Minute auf die offenen Anmeldepfade (`sign_in`
  im `Caddyfile`) und antwortet darüber sofort 429, bevor der Server einen Rumpf liest. Das hält
  eine Passwortliste ab, nicht einen Haushalt hinter einer Adresse oder das QR-Abfragen; die
  feineren Grenzen (Fehlversuche je Adresse und Name, Tagesgrenze, Tor für gleichzeitige
  Prüfungen, `ipThrottle()` je Route) bleiben im Server — `caddy-login-brake`. Wer Adressen
  länger aussperren will, setzt fail2ban auf Caddys Zugriffsprotokoll (JSON, `docker compose
  logs caddy`): ein Filter auf `"status":429` mit `"uri":"/api/v2/auth/` und die Adresse aus
  `request.client_ip`, Sperre in der Firewall des Hosts, nicht im Container.
- App und Jobs verbinden sich als Laufzeitrolle `brickinventory_app` ohne
  Superuser-, CREATEROLE- oder CREATEDB-Recht und ohne Mitgliedschaft in
  `pg_execute_server_program` & Co.; sie darf nur Zeilen lesen und schreiben,
  Sequenzen weiterzählen und temporäre Tabellen anlegen (ab PostgreSQL 17
  dazu MAINTAIN für VACUUM/ANALYZE), kein DROP, ALTER oder CREATE. Datenbank,
  Tabellen und Funktionen gehören der Migrationsrolle
  `brickinventory_migration`, deren Passwort nur der einmalige Dienst
  `migration` kennt (Erststart, Migrationen, Restore); Default Privileges geben
  der Laufzeitrolle die Zeilenrechte an jeder neuen Tabelle. Den Superuser
  kennen nur Postgres und die einmaligen Dienste `db-roles` (vor den
  Migrationen) und `db-grants` (danach), beide mit `postgres/app-role.sh` aus
  dem eigenen, signierten PostgreSQL-Image (`Dockerfile.postgres`). Alle Rechte
  an diese Rollen vergibt das Skript; `db/base.sql` enthält keine, und solange
  die Laufzeitrolle `password_hash` lesen dürfte, startet die App nicht. Läuft
  die App doch als Superuser, warnt der Start — `db-role-db`,
  `base-grants-db`, `compose-hardening`.
- `db-roles` läuft als Superuser in einer Datenbank, die der Migrationsrolle gehört.
  Deshalb fester `search_path=pg_catalog,pg_temp` und `role=none` schon beim
  Verbinden (PGOPTIONS), nur `pg_catalog.`-Funktionen, zuerst
  `ALTER DATABASE … RESET ALL` und `ALTER ROLE <app> … RESET ALL`; bei aktiven
  Event-Triggern bricht es ab — `db-role-db` (stellt den Angriff mit eigenem
  `set_config` und Operator nach). Wer selbst als Superuser `psql` in dieser
  Datenbank öffnet, setzt `PGOPTIONS='-c search_path=pg_catalog,pg_temp'`.
- `scripts/ops/restore.sh` spielt den Dump als Migrationsrolle ein, in einer
  Transaktion; Funktionen und Prüfregeln aus dem Dump laufen nie als
  Superuser — `backup-restore-db`.
- Sitzungsgeheimnis und alle Datenbankpasswörter nur als Docker-Secrets
  (`./secrets/`, Ordner 700, `scripts/ops/setup-secrets.sh`), kein
  Dienst bekommt sie als Umgebungsvariable (`docker inspect`) —
  `compose-secrets`, `secrets-set-up`, `db-role-db`. Klartext
  nur als bewusste Ausnahme (Port 3000 in `compose.yaml` einkommentieren,
  `COOKIE_SECURE=0`).
- `caddy/data/` mitsichern und wie ein Passwort behandeln (Schlüssel der CA).
- Postgres hängt nur im internen Netz `db-net` (ohne Weg nach draussen),
  schreibt nur in Daten und Socket (`read_only`); jedes tmpfs ist `noexec`,
  `nosuid`, `nodev` und begrenzt; jeder Dienst schreibt sein Docker-Protokoll
  mit `driver: local`, höchstens 5 × 10 MB — `compose-operation`.
- `migration` hängt ebenfalls nur an `db-net`, `keys`, `data-permissions`
  und `caddy-permissions` laufen ohne Netz. `app`, `jobs` und `caddy` brauchen das
  Internet; den Weg ins Heimnetz sperrt optional eine `DOCKER-USER`-Regel auf
  ihr festes Subnetz (UPGRADE.md#caddy-image) — `compose-hardening`.
- Mehrere Web-Prozesse je Datenbank: Budget je Konto und PDF-Tickets zählen in
  PostgreSQL (`api_budget`, `pdf_tickets`, Migration 0135), ebenso Anmelde- und
  Gutscheinbremsen; die Kontoschranke schützt bewusst den Speicher
  des einzelnen Prozesses (UPGRADE.md#mehrere-web-prozesse) — `web-two-instances-db`.
- Ohne `NODE_ENV` gelten alle Regeln des Betriebs (Startverbote, Superuser-
  Verbot, verborgene 5xx-Texte, sicheres Cookie); nur `development` und
  `test` lockern sie — `operation-without-node-env-db`.
- Der Datenschlüssel lässt sich wechseln (`scripts/ops/rotate-data-key.sh`,
  `DATA_KEY_ALT_FILE`); der Start schreibt alles mit dem neuen neu —
  `data-key-switch-db`.
- Gelöschte Konten verschwinden auch aus den Kopien `vor_migration_*`; diese
  verfallen nach 30 Tagen, das Verwaltungsprotokoll nach einem Jahr —
  `account-delete-traces-db`. Sicherungen enthalten Sitzungen,
  Anmeldezähler und Protokollzeilen nicht — `backup-restore-db`.
- Kein Datenbank-Werkzeug im Browser — `compose-operation`. Zum Nachsehen dient `psql` als Leserolle
  `brickinventory_lesen` im Postgres-Container. Die Leserolle liest nur eine
  Allowlist je Tabelle (`read_columns` in `postgres/app-role.sql`): eine neue
  Tabelle oder Spalte bleibt unlesbar, bis sie dort steht; Tokens, Sitzungen,
  Passwort-Hashes, TOTP, Einstellungswerte und Gutschein-PINs stehen nicht
  darin — `db-role-db`.
- `scripts/ops/restore.sh` entpackt ein data-Archiv nur, wenn es aus Dateien und
  Ordnern unter `data/` besteht (`scripts/ops/check-archive.sh`) — `restore-archive`.
- Container ohne Capabilities ausser den nötigen, `read_only`,
  `no-new-privileges`, und mit Grenzen für Speicher, Prozesse und CPU
  (`mem_limit`, `pids_limit`, `cpus`) — `compose-limits-key`.
- Den Datenschlüssel legt der Einmal-Dienst `keys` an
  (`create-keys.sh`, ohne Netz); app und jobs sehen ihn nur lesend —
  `compose-limits-key`. Er legt keinen neuen an, solange `./data` Daten enthält
  oder ein Schlüssel unter altem Namen liegt; den alten Namen `datenschluessel`
  übernimmt er unverändert (UPGRADE.md#schluessel-ordner) — `data-key-rename`. Getrennt von `data/` sichern, sonst sind
  Geheimnisse und Gutschein-PDFs einer Sicherung nicht lesbar.
- Der Server liest Geheimnisse aus Dateien (`SESSION_SECRET_FILE`,
  `PGPASSWORD_FILE`, `DATABASE_URL_FILE`, `ADMIN_PASSWORD_FILE`) —
  `secret-files`.
- Sicherungen immer mit age an öffentliche Schlüssel verschlüsselt
  (`./backup-recipients.txt`), ohne Klartext daneben; ohne Empfänger keine
  Sicherung, ausser mit ausdrücklichem `BACKUP_PLAINTEXT=yes`. Der private
  Schlüssel liegt nicht auf dem Server — `backup-encrypted`.

## Android: Resilienz (MASVS)

**Verteilung:** Die App kommt über Google Play (Play App Signing) und als freie Fassung ohne
Google-Dienste an der GitHub-Release, mit eigenem Schlüssel (`FOSS_*`, `docs/RELEASING.md`), gebaut
ohne Secrets und Cache, signiert nur vom Skript auf `main`, bescheinigt; ihr Zertifikat steht in
`ANDROID_FOSS_CERT_SHA256` und gehört bei Betreibern mit Nutzern dieser Fassung in
`PASSKEY_ANDROID_CERTIFICATES`. Google signiert die ausgelieferte App mit dem von Google erzeugten
App-Signaturschlüssel (`A9:AE:57:70:…:DD:0F`); weder Inhaber noch GitHub halten ihn. Der Server
nimmt Passkeys und den Geräteschlüssel nur von Apps an, deren Zertifikat er kennt: Die
veröffentlichten sind eingebaut (erzeugt aus `Android-App/tools/release-certificate.sha256`; der
frühere eigene Schlüssel bleibt dort, bis keine GitHub-Fassung mehr im Einsatz ist),
`PASSKEY_ANDROID_CERTIFICATES` ergänzt weitere, `only:` davor ersetzt die eingebauten. Damit
antwortet `/.well-known/assetlinks.json` auf jedem Server und nennt die veröffentlichte App: Es
erlaubt ihr, Passkeys für diesen Host nach einer Abfrage des Systems zu nutzen, gibt aber keinen
Zugang. Wer den Server betreibt, vertraut bereits dem Code desselben Herausgebers; neu dazu kommt,
dass Google den Signaturschlüssel der App hält. Ohne die Vorgabe bliebe jeder App-Zugang eines
Betreibers, der die Variable nicht kannte, ungebunden. Das Bundle signiert die CI nur mit
dem Upload-Schlüssel (docs/ANDROID-RELEASE.md Schritt 6). Die App installiert und prüft keine
Updates selbst (`REQUEST_INSTALL_PACKAGES` fehlt, siehe „Bekannte Restrisiken“). Die
GitHub-Release eines Etiketts trägt nur die freie Fassung; bescheinigt (Sigstore) werden das
eingelieferte Bundle und dieses APK.

Angestrebt ist **MASVS L1 ohne RESILIENCE (Profil „L1“, nicht „R“)**, mit einzelnen
L2-Massnahmen dort, wo Daten des Kontos liegen (sec17 B-N11):

- Keine Root-, Debugger-, Hook- oder Play-Integrity-Erkennung und kein Abgleich
  der eigenen Signatur zur Laufzeit. Die App ist quelloffen; wer sie auf seinem Gerät
  untersucht, ist meist ihr Besitzer. Solche Prüfungen lassen sich mit Frida oder Magisk
  umgehen und sperrten Nutzer eigener ROMs aus, ohne Daten zu schützen.
- Was sie schützen sollten, liegt an anderer Stelle: Der Server prüft jeden
  Zugriff; Token und lokale Ablagen sind im Keystore bzw. mit einem davon
  umhüllten Schlüssel verschlüsselt, beim Abmelden wird dieser erneuert; ein Update
  nimmt Android nur mit derselben Signatur an, und es kommt nur über Play; PDFs von
  Dritten rendert ein isolierter Prozess.
- R8 verkleinert und benennt um, auch die API-Modelle; Keep-Regeln nur, wo
  Reflexion oder das Framework es verlangen (`Android-App/app/proguard-rules.pro`).

- **MASVS-R wird nicht angestrebt, Play Integrity nicht eingebaut — auch unter Play
  (Stand 08.12.2026):** Die Verteilung über Play ändert an den Gründen nichts.
  1. *Wer prüft:* Ein Integritätsurteil entschlüsselt und prüft nur, wer den Schlüssel des
     Google-Cloud-Projekts hinter dem Play-Konto hat. Der Server läuft aber bei jedem
     Betreiber selbst; jeder bräuchte diesen Schlüssel (dann wäre er kein Geheimnis mehr)
     oder fragte für jede Prüfung bei einem Dienst des Entwicklers nach (ein zentraler
     Dienst, den das Projekt bewusst nicht hat).
  2. *Wen es aussperrt:* Geräte ohne zertifizierte Google-Dienste (GrapheneOS, /e/, eigene
     ROMs) bestehen `MEETS_DEVICE_INTEGRITY` nicht und verlören heikle Schritte.
  3. *Was es meldet:* Jede Prüfung gibt Google Gerätesignale und den Zeitpunkt der Nutzung.
  4. *Was es zusätzlich brächte:* Für die Daten zählt die Integrität bei heiklen Schritten,
     und die prüft der Server selbst und nicht umgehbar in der App: Den Geräteschlüssel des
     Schrittschutzes nimmt er nur mit Key Attestation an (TEE oder StrongBox,
     Gerätesperre, App-Paket und Signatur, gesperrter Bootloader und verifizierter
     Start aus RootOfTrust, keine widerrufene Kette, auf Wunsch Mindest-Patchstand;
     siehe „Anmeldung und Sitzung“). Die geprüfte Signatur ist die des App-Signaturschlüssels;
     Play signiert mit dem von Google erzeugten, `PASSKEY_ANDROID_CERTIFICATES` muss ihn
     also annehmen. Play-Lizenzprüfung („aus Play installiert“) schützt keine Daten.
  Heikle Schritte (Verwaltung, zweiter Faktor, Gutschein-PIN eines Zugangs mit Schlüssel)
  gehen damit nur von einem unveränderten Gerät mit echter App; Gutscheine eines Zugangs
  ohne Schlüssel nur mit einem Step-up-Beweis (siehe oben).
  Nicht abgedeckt: Lesen und Ändern auf einem gerooteten oder mit Hooks
  versehenen Gerät ausserhalb dieser Schritte (Anzeige, Bestand) und eine
  Lücke im Gerät selbst, die RootOfTrust nicht verrät. Neu zu entscheiden, sobald der
  Server Integritätsurteile ohne Google-Konto des Betreibers prüfen kann.
- **App-Sperre ist ein Sichtschutz der Oberfläche** (N3): Sie verdeckt die App
  nach der gewählten Zeit im Hintergrund und verlangt zum Weitermachen
  Gerätesperre oder Biometrie. Neu installiert mit Displaysperre steht sie auf
  5 Minuten, und die Einrichtung bietet sie an; ein Update stellt nichts um. Sie verschlüsselt nichts zusätzlich und hält
  Hintergrundarbeit (Ausgang, Preisalarm, Widget-Abruf) nicht auf. Die Daten
  schützen der Keystore (Token und Ablagen nur bei entsperrtem Gerät) und der
  Schrittschutz am Server; das Widget verdeckt Beträge, solange die Sperre
  greifen kann. Ist sie eingeschaltet, zeigt die App-Übersicht kein Vorschaubild
  (ab Android 13 `setRecentsScreenshotEnabled(false)`, darunter FLAG_SECURE),
  unabhängig von „Vorschau verbergen“. Ansichten mit Einkaufspreis oder Sammlungswert
  (Finanzen, Set-Detail, Käufe, Teil-Detail, die Gastansichten mit Werten) sperren
  Bildschirmfotos und Aufnahmen immer (`PrivacyShield`, `FinanceSecureWindowTest`).
  Die Schlüssel von Token und Ablagen hängen an der Gerätesperre, nicht an der App-Sperre
  (`setUnlockedDeviceRequired` in `core-security/…/TokenVault.kt`): Ohne Displaysperre schützt
  der Keystore sie nicht vor jemandem, der das entsperrte Gerät in der Hand hat, und die
  App-Sperre allein hält nur den Blick auf die Oberfläche auf. Für solche Geräte gibt es die
  **App-PIN** (Einstellungen → Sicherheit): Ein per PBKDF2 aus der PIN abgeleiteter Schlüssel
  umhüllt den Ablage-Schlüssel zusätzlich (`AppPin.kt`, `PinVault`); ab dem dritten Fehlversuch
  wartet die App, der zehnte löscht die lokalen Daten und meldet ab (`AppPinTest`).
  Die „strenge Sperre“ bindet zusätzlich den Ablage-Schlüssel an eine frische Authentisierung
  (`Android-App/docs/SECURITY.md`, „Strenge Sperre“); neu installiert mit Displaysperre ist sie an,
  eine bestehende Installation bekommt sie einmal angeboten.
- **Keine Sperrprüfung unter einem privaten Pin**: Gilt der Pin einer eigenen Wurzel (interne
  CA aus dem QR-Code oder bestätigter Erstkontakt), prüft die App die Kette bis zu ihm ohne
  Sperrlisten oder OCSP (`isRevocationEnabled = false` in `fitsToPin()`,
  `core-security/…/PinTrust.kt`); eine interne CA veröffentlicht keine. Ein vom Server
  zurückgezogenes, aber noch gültiges Zertifikat dieser CA nimmt die App also an, solange
  seine Kette bis zum Pin reicht. Abhilfe bei Verdacht ist ein neuer Schlüssel der CA
  (`scripts/ops/setup-ca.sh`) und neues Koppeln; unter einem öffentlichen Pin gilt die
  Systemprüfung des Geräts.
- **Release-Signatur** (N5): Der App-Signaturschlüssel liegt nicht bei GitHub, nur bei Google
  Play (Play App Signing) und offline beim Inhaber. Der Server vertraut seiner Signatur über die
  Key Attestation des Schrittschutzes; wer ihn aus einer Environment erbeutete, signierte
  Updates, die Server und Geräte annehmen. Die CI signiert kein APK mehr, sondern nur das Bundle,
  und zwar mit dem Upload-Schlüssel aus der Environment `release`; fehlt er, bricht der Lauf ab
  (`release-keys.sh`) — `ci-scripts.test.js`, „a real release signs the bundle only with the
  upload key“. Ein Bundle mit dem App-Zertifikat hält *Bundle und APK prüfen* auf
  (`release-check.py bundle`, `release-check.test.js`); jedes Secret steht in genau einem
  Schritt (`release-guard.js`). Dass der Inhaber seine eigene Freigabe erteilen darf (`prevent_self_review` aus),
  meldet der Workflow als Warnung, ausser ein *Wait timer* von mindestens 30 Minuten steht
  (`env-protected.sh`): Bewusste Entscheidung des Ein-Personen-Projekts, eine harte Bedingung
  sperrte jedes Release, solange es keinen zweiten Menschen gibt. Was der Inhaber dafür einmal
  tut (Upload-Schlüssel und Play-Dienstkonto hinterlegen, alte Secrets und die Environment
  `release-beschreibung` löschen, Wartezeit oder zweiter Prüfer): `docs/ANDROID-RELEASE.md`,
  „Umstellung vom 17.12.2026“ und Teil 1, Schritte 1, 6 und 7. Das Restrisiko steht
  unten („Updates der Android-App über Google Play“).
- **Erstkontakt und neuer Serverschlüssel unter öffentlicher CA** (Prüfung
  476e4a4, M1; Tiefprüfung A-S-5): Auf jeder Android-Version nur mit einer Bestätigung
  aus zweiter Quelle — dem QR-Code der Webapp vom angemeldeten Bildschirm (Zertifikat-Code
  unter Einstellungen → Server-Zertifikat oder Anmelde-Code mit `leaf`, beide über alle
  32 Bytes) oder dem abgetippten Fingerabdruck (letzte 32 Hex-Zeichen). Beim Koppeln mit
  einem Code, dessen `fp` die App noch nicht kennt, genügt ein Kurzvergleich: Die App zieht
  nach dem Scan sechs Zufallsziffern, die Webapp antwortet für ihren eigenen Schlüssel mit
  sechs Ziffern aus SHA-256 über `fp` und Zahl (`POST /auth/qr-pairing/:id/compare-code`,
  `shared/pairing-compare-code.json`). Ein untergeschobener Code hat seinen Schlüssel vor der
  Zahl festgelegt und trifft mit 10⁻⁶ je Versuch (vorab gerechnet höchstens um 10⁻⁵); wer
  „Stimmt überein“ ohne Hinsehen tippt, prüft nichts — das Restrisiko jedes Kurzvergleichs. Ein Tipp genügt
  nie, auch ab Android 16: Dass das System Certificate Transparency auf dem eigenen
  TrustManager-Pfad der App durchsetzt, ist nicht belegt
  (`CertificateUnresolved.transcriptNeeded`; ein Gerätetest bräuchte eine öffentlich
  vertraute Kette ohne SCT). Ein neuer Serverschlüssel gilt nie still, auch nicht unter
  einem schon gesehenen Zwischenzertifikat (`checkSheet()` in `PinTrust.kt`,
  `CertificatePinTest`): Wer kurz DNS oder den DynDNS-Namen kontrolliert, bekäme dort ein
  Zertifikat. Still gilt ein neuer Schlüssel nur über einen Code mit `fp` vom angemeldeten
  Bildschirm. Caddy behält seinen Schlüssel beim Erneuern (`reuse_private_keys`,
  UPGRADE.md#schluessel-behalten), damit die Frage selten und auffällig bleibt.
- **Daten auf dem Gerät** (N1, N3): Adresse, Benutzername, Herkunft des Tokens,
  Widget-Zahlen und Abmeldeaufträge liegen unter einem Keystore-Schlüssel, der
  nur entsperrt arbeitet; ein Schlüssel ohne diese Bedingung bleibt nur für Pins
  und den Nutzer-CA-Schalter, weil jede TLS-Verbindung sie braucht. Einzelheiten
  und Begründung: `Android-App/INVARIANTEN.md`, „Daten auf dem Gerät“.

### Release-Freigabe stärken (Anleitung für den Inhaber)

Heute genügt eine Person mit Zugang zum GitHub-Konto und zur Environment `release`, um ein
Bundle in Play einzuliefern; was Play an die Geräte gibt, entscheidet der Track
(`PLAY_TRACK`, Vorgabe `internal`) und, für die Produktion, die Freigabe in der Play Console.
Drei Wege machen daraus mehr als eine Hürde; jeder lässt sich einzeln einführen.
Workflow-Änderungen dafür bespricht der Inhaber vorher, sie stehen hier nur als Vorschlag.

1. **Upload-Schlüssel offline** (`docs/ANDROID-RELEASE.md`, Schritt 6): Der
   App-Signaturschlüssel liegt schon nicht bei GitHub. Wer auch den Upload-Schlüssel
   herausnehmen will, signiert das Bundle offline und liefert es von Hand in der Play Console
   ein; ein erbeutetes Konto liefert dann kein Bundle mehr ein, das Play annimmt. Bis dahin
   bremst der *Wait timer* in `release` (Schritt 1).
2. **Zweiter Prüfer.** Eine zweite Person (eigenes Konto mit Zwei-Faktor) unter
   *Settings → Environments → release* als
   *Required reviewer* eintragen und *Prevent self-review* einschalten; die Warnung
   „Selbstfreigabe“ im Lauf *Bundle signieren* fehlt dann. Der zweite Prüfer gibt nur
   frei, wenn Etikett, Commit und Änderungen zu einer angekündigten Fassung passen.
   *Allow administrators to bypass* bleibt aus (der Workflow prüft es).
   - Prüfen: `gh api repos/<besitzer>/<repo>/environments/release --jq '.protection_rules'`
     zeigt `"prevent_self_review": true` und den zweiten Prüfer.
   - Der zweite Prüfer bekommt Leserecht am Repository, kein Schreibrecht: Er muss
     nur freigeben, nicht pushen; *Deployment branches* bleibt auf `main`.
3. **Haltefenster in Play.** Der Job `play` liefert in einen Test-Track (`internal`); in die
   Produktion hebt der Inhaber eine Fassung erst nach 48–72 Stunden in der Play Console,
   gern als gestaffelte Einführung. So bleibt Zeit, eine unerwartete Fassung zu bemerken
   (Mail der Play Console bei jeder Einlieferung) und sie anzuhalten, bevor sie Geräte
   erreicht. Nachteil: Ein dringender Fix braucht ebenso lang oder einen bewussten Handgriff.

Reihenfolge nach Wirkung: 1 nimmt GitHub den Schlüssel, 2 verlangt einen
zweiten Menschen, 3 gibt Zeit zum Bemerken. Ein Schlüssel in HSM oder Cloud-KMS
für die Upload-Signatur bleibt eine Entscheidung über Infrastruktur.

Einzelheiten: `Android-App/docs/SECURITY.md`, Abschnitte „Manipulationsschutz“ und
„Daten auf dem Gerät“. Eine Änderung dieser Entscheidung gehört hierher.

## Bekannte Restrisiken

- **Web-Systemrolle quer über Konten:** Kein `BYPASSRLS` (0183), keine Policy und keine Tabelle
  mit Zeilenschutz (0221–0225): Konten, Zugänge, Geräte, Haushalt und Aufträge nur über
  Funktionen der Eigentümerin, ein Konto oder Hash je Aufruf, Listen nur für nachgewiesene
  Verwalter. Codeausführung im Web-Prozess holt Passwort-Hashes deshalb nur noch Konto für Konto
  über die Anmeldefunktion (Name für Name; argon2 läuft in der App, die Datenbank kann das Passwort
  nicht selbst prüfen), Token-Hashes gar nicht mehr. Welche Aufrufe einen Systemrahmen nehmen, hält
  `scripts/checks/system-frames.json` fest.

- **Freigabe: Link und Postfach**: Wer den Link hat und das Postfach der eingeladenen Person
  mitliest (weitergeleitete Mail samt Code, geteiltes Postfach, übernommenes Konto), sieht die
  freigegebenen Bereiche bis zum Widerruf oder Ablauf. Das Zugriffsprotokoll und „Geräte“ in der
  Liste zeigen dem Besitzer neue Geräte; die Freigabe wirkt nur lesend.
- **Freigabe: Server im Internet**: Damit Gäste von aussen öffnen können, muss der Server unter
  `APP_BASE_URL` aus dem Internet erreichbar sein. Damit sind auch Anmeldung und API von dort
  erreichbar; die Drosseln, der zweite Faktor und `TRUST_PROXY` (Betrieb) gelten dann ohne LAN als
  Schutz davor.
- **Freigabe: Code offline**: Wer die Datenbank liest, kann einen achtstelligen Code aus seinem
  Hash in Sekunden erraten; er gilt aber nur 15 Minuten und braucht den Token, den die Datenbank
  ebenfalls nur gehasht kennt.
- **Freigabe: Gastsitzung älterer Apps nicht gerätegebunden**: Neue App-Fassungen binden die
  Gastsitzung beim Bestätigen an einen eigenen Schlüssel je Freigabe (`request_key`, Migration 0163);
  jede Anfrage braucht dann `X-Request-Proof`, ein kopierter `guest_token` öffnet nichts
  (`share-guest-proof-db`). Ohne Attestierung: Der Schlüssel bindet an das Gerät, das den Code
  bestätigt hat, nicht an eine geprüfte App — wer den Code hat, kann ohnehin bestätigen. Sitzungen
  älterer Apps ohne Schlüssel gelten im Übergang weiter, enden aber nach 7 statt 30 Tagen ohne
  Nutzung; der Besitzer sieht sie unter der Freigabe („ohne Geräteschlüssel“) und widerruft. Ab
  `REQUEST_PROOF_REQUIRED_FROM` enden sie, und eine App-Bestätigung ohne Schlüssel wird abgelehnt.

- **Erste Kopplung des Wurzelzertifikats**: Wer `/ca.crt` bei der ersten
  Installation auf einem Gerät abfängt, kann eine eigene Wurzel unterschieben.
  Abhilfe ist der Abgleich des Fingerabdrucks mit dem auf dem Server
  (UPGRADE.md#wurzelzertifikat). Die App ist davon nicht betroffen: Sie bekommt den
  Fingerabdruck über den QR-Code vom angemeldeten Bildschirm.
- **Reichweite der internen CA**: Ein Gerät, das die Wurzel installiert,
  vertraut ihr für jede Adresse. Wer `caddy/data/` (Schlüssel) erbeutet, kann
  diesen Geräten jede Seite vortäuschen. Die App vertraut nur dem gepinnten
  Schlüssel. Die eigene CA aus `scripts/ops/setup-ca.sh` ist auf `BRICK_HOST`
  namensbeschränkt; nur mit `CA_WITHOUT_NAME_CONSTRAINTS=yes` gilt Caddys eigene
  CA für jede Adresse.
- **Nachweis des Servers und eine gestohlene Datenbank**: Der Schlüssel des Nachweises ist der Token-Hash, den die
  Datenbank speichert. Wer sie liest (etwa eine entschlüsselte Sicherung) und dazu die Verbindung mit einem gültigen
  Zertifikat für den Namen umleitet, kann sich der App gegenüber ausweisen und erhält dann ihr Token. Bisher stand der
  Dialog dazwischen. Nach einem solchen Diebstahl die App-Zugänge widerrufen; eine neue Anmeldung ergibt einen neuen
  Schlüssel.
- **Nachweis des Servers und das Innere des Netzes**: Der Nachweis vertraut dem, der unter `TLS_PROOF_ADDRESS`
  antwortet. Im Docker-Netz von `compose.yaml` ist das Caddys feste Adresse. Eine vom Betreiber genannte Adresse darf
  nicht über ein Netz führen, das andere umleiten können, und muss die Stelle sein, deren Zertifikat die App sieht;
  sonst meldet die App einen anderen Server.
- **Klartext**: Wer Port 3000 wieder veröffentlicht, schickt im Browser
  Passwort und Sitzung unverschlüsselt. Die Android-App verbindet sich nur
  über HTTPS; eine `http://`-Adresse lehnt sie ab.
- **Tokens im Überlappungsfenster**: Nach einem Tausch gilt der alte Token
  bis zu 5 min (bis zur ersten Nutzung des neuen). Geht die Antwort verloren
  und vergehen 5 min, muss die App neu gekoppelt werden.
- **Gestohlenes Gerät bis zur Höchstdauer**: Ein gestohlenes Gerät, das weiter tauscht,
  bleibt angemeldet, bis es in der Geräteliste entfernt wird oder `TOKEN_MAX_DAYS` ab der
  Anmeldung abläuft. Ein nur kopierter Token tauscht bei einer Familie mit
  Anfrageschlüssel nicht mehr (Beweis nötig); ohne Schlüssel weiterhin.
- **Familien ohne Anfrageschlüssel**: Ältere Apps, Zugänge von vor dem Update, Geräte ohne Key
  Attestation (offener Bootloader, eigene ROMs) und in der Web-App angelegte Tokens signieren
  nicht. Für sie gilt weiter: Wer den Token kopiert, liest und schreibt, und er kann ihn selbst
  tauschen, bis das echte Gerät mit dem alten zurückkommt (Wiederverwendung sperrt dann die
  Familie). Begrenzt durch die feste Höchstdauer, die Hinweis-Mail bei neuem Gerät und die
  Geräteliste. Bei gebundenen Familien bleibt: Schadsoftware mit der UID der App kann den
  Keystore-Schlüssel benutzen wie die App (nicht herauslesen); sie handelt dann vom Gerät aus,
  solange sie dort läuft. Und: Wer den Token schon in den ersten zehn Minuten nach der Anmeldung
  hat, kann vor der App einen eigenen Anfrageschlüssel hinterlegen; die App bekommt dann
  `device_key_exists`, ihre Anfragen scheitern und sie meldet sich ab. Der Eindringling bleibt,
  bis der Zugang in der Geräteliste endet (Hinweis-Mail „Neue Anmeldung“ wie bisher).
- **Tagesgrenze an unbekannten Geräten**: 50 Fehlversuche eines Fremden
  sperren die Passwortanmeldung ohne zweiten Faktor für einen Tag auf jedem
  Gerät, mit dem sich der Inhaber noch nicht angemeldet hat (neuer Browser,
  gelöschte Cookies, die App). Bekannte Browser, Passkey, der Freigabelink
  der Mail und „Passwort vergessen“ bleiben offen; die Mail an den Inhaber
  meldet die Grenze.
- **Bekannte Browser und die Anmeldebremse**: Ein Browser, der sich in den letzten 30 Tagen mit
  dem Konto angemeldet hat (Geräte-Cookie), ist von der Sperre je Adresse über alle Namen (30 in
  15 Minuten) und von der wachsenden Wartezeit je Konto ausgenommen (`loginAllowed()` in
  `src/account/credentials/loginLimiter.ts`). Wer das Geräte-Cookie stiehlt, erbt diese Ausnahme; weiter
  gelten dann die Sperre je Adresse und eingegebenem Namen (5 in 15 Minuten) und die Tagesgrenze
  von 50 Fehlversuchen, die jeder bekannte Browser für sich zählt. Ein Fremder hinter derselben
  Adresse (NAT, Proxy) erbt sie nicht. Ablauf:
  [security-flows.md](security-flows.de.md#1-anmeldung-im-browser-passwort-totp-passkey).
- **Zweiter Faktor abschaltbar**: Ohne Eintrag gilt `REQUIRE_SECOND_FACTOR=all`
  (`factorDefault()` in `src/infra/config.ts`). Wer `admins` setzt, lässt normale Konten mit dem
  Passwort allein herein; der Betrieb startet dann nur mit `REQUIRE_SECOND_FACTOR` in
  `PROTECTION_OFF_CONFIRMED` (`startBans()` in `src/infra/configChecks.ts`, `protection-off`). Ein Konto ohne TOTP kann sich mit Passkey ODER Passwort anmelden;
  erst „Nur Passkey“ schaltet das Passwort ab. Passkeys brauchen einen Namen in `APP_BASE_URL`
  (keine IP-Adresse).
- **„Nur Passkey“ und das Postfach**: Wer das Postfach liest, kann über „Konto sperren“ alle
  Passkeys widerrufen und mit „Passwort vergessen“ ein neues Passwort setzen; danach gilt das
  Passwort wieder. Das ist der Rückweg des Inhabers, der alle Passkeys verloren hat, und so
  stark wie das Postfach (wie vor „Nur Passkey“).
- **Haushalt nach einem Einbruch**: „Passwort vergessen“ und „Konto sperren“ lösen nur
  die Verknüpfung nach oben (Hauptkonten, die dieses Konto sehen) und offene Einladungen.
  Unterkonten, die der Eindringling diesem Konto angehängt hat, bleiben; sie sehen nichts
  von diesem Konto, und die Hinweis-Mail an jedes Unterkonto meldet den Beitritt.
- **Datenschlüssel im selben Container wie die App**: Die Container `app` und `jobs` lesen den
  Schlüssel beim Start und halten ihn im Speicher, weil sie mit ihm Geheimnisse, Gutschein-PDFs,
  Cookies und HMACs ver- und entschlüsseln. Wer im Web- oder Jobs-Prozess Code ausführt oder den
  Container übernimmt, hat damit den Schlüssel und alles, was er schützt; kein Ablagemodus
  (Datei, Docker-Secret, Umgebungsvariable) ändert das. Der Schlüssel schützt Datenbank-Abzüge,
  Sicherungen und eine erbeutete Datenbankrolle, nicht einen erbeuteten App-Prozess; dagegen
  stehen die Härtung der Container (`read_only`, keine Capabilities, kein neues Privileg) und die
  schmalen Datenbankrollen. Ein externer Schlüsseldienst (KMS/HSM) wäre die Abhilfe und ist für
  einen Heimserver bewusst nicht vorgesehen.
- **Datenschlüssel auf demselben Rechner**: Der Schlüssel ist das Docker-Secret `data_key`
  (Vorgabe von `compose.yaml`), Quelle `secrets/data_key` oder bei älteren Installationen
  `keys/data-key` (`DATA_KEY_SECRET_FILE`), in beiden Fällen auf dem Server. Wer den ganzen Rechner
  hat, hat auch die Geheimnisse. Der Schlüssel liegt nur als Secret-Datei unter `/run/secrets` in
  genau den Diensten, die ihn brauchen, in keinem Volume, und ein fehlendes Secret hält den Start
  an, statt still einen neuen Schlüssel anzulegen. Liegt er doch in `data/`, verweigern
  `setup-secrets.sh`, der Dienst `keys` und der Server den Start, ausser `PROTECTION_OFF_CONFIRMED`
  nennt `DATA_KEY_FILE`. Eine Sicherung gibt ihn nicht preis: `backup.sh` nimmt den Schlüssel nie
  mit, und README/UPGRADE verlangen, `keys/` und `secrets/` aus Ordnersicherungen auszunehmen
  (UPGRADE.md#datenschluessel-secret) — `compose-secrets`, `secrets-set-up`, `protection-off`.
- **Eine erbeutete Sitzung reicht für die Sammlung, nicht für Dauer**: Wer eine offene
  Sitzung oder einen App-Token hat (mit Anfrageschlüssel nur zusammen mit dem Gerät), liest und ändert die Sammlung, beendet andere Zugänge
  und nutzt Verwalterrouten (Token nur mit Scope `voll` und Schrittfreigabe des Geräts) —
  solange die Sitzung lebt. Übernehmen oder sich festsetzen kann er nicht mehr: E-Mail,
  Passwort, zweiter Faktor und Löschen verlangen den Step-up, ebenso jeder neue dauerhafte
  Zugang (App-Token, QR-Zugang, Passkey, Haushaltsbeitritt). Ohne zweiten Faktor ist der
  Beweis das Passwort — wer es mit der Sitzung zusammen abgreift (Phishing), kommt
  weiter; deshalb empfiehlt die Oberfläche den zweiten Faktor. Ausgleich: Hinweis-Mails
  (neuer Zugang, Passkey, Passwortwechsel, 2FA, Haushalt, neue Adresse an die alte mit
  „Das war ich nicht“), Leerlauf- und Höchstdauer der Sitzung, das Verwaltungsprotokoll
  und „Passwort vergessen“.
- **Geheimnisse auf demselben Rechner**: `./secrets/` ist nur für seinen
  Besitzer offen; wer root auf dem Server ist, liest sie trotzdem.
- **Anfrage-Raten am Rand**: Caddy begrenzt bei den Anmeldewegen Grösse und
  Tempo des Rumpfs und je Client-Adresse 120 Anfragen in der Minute (`rate_limit`,
  Zone `sign_in` im `Caddyfile`, siehe „Betrieb“), aber keine gleichzeitigen
  Anmeldungen. Viele Adressen zugleich (Botnetz) bleiben darunter; die Zahl
  gleichzeitiger Passwortprüfungen begrenzt deshalb der Server (Schranke mit
  Vorrang bekannter Anmeldungen, 503 bei Überlast): Eine verteilte Flut
  verlangsamt die Anmeldung für alle, statt den Server zu belegen.
- **Altbestand im Bildcache**: Bilder, die vor dieser Fassung aus Angaben
  eines Clients geladen wurden, bleiben liegen, bis sie neu geladen werden.
- **Fremdkontingent**: Nicht-Verwalter bekommen zusammen höchstens die Hälfte;
  ein Verwalter oder ein Hintergrundlauf kann den Rest weiterhin aufbrauchen.
- **Sitzungsversion zwischengespeichert**: Läuft mehr als ein Webprozess,
  sieht ein anderer Prozess eine beendete Sitzung bis zu 5 s später als
  beendet (im eigenen Prozess sofort).
- **ZAP**: Der Baseline-Lauf sieht die öffentlichen Seiten; ein zweiter Lauf mit dem
  Sitzungs-Cookie eines Wegwerfkontos (`.github/scripts/zap-session-scan.sh`) die Seiten nach der
  Anmeldung, der API-Lauf mit App-Token die Routen aus `docs/openapi-v2.json`. Alle passiv bzw.
  gegen einen frischen Server; einen aktiven Scan der Web-Oberfläche gibt es nicht.
- **Geteilte Anleitungen**: `shared_instructions` gilt serverweit je Setnummer. Ausgeliefert werden
  sie nur zu Sets im eigenen Bestand; wer ein Set erfasst, dessen Anleitungen schon jemand geladen
  hatte, sieht sie aber sofort statt nach dem Abruf und erfährt so, dass es irgendwann ein anderes
  Konto erfasst hatte (nicht welches, nicht wann). Hingenommen: Anleitungen sind öffentlich, und je
  Konto neu laden kostete jedem Haushalt die Kontingente der Quellen.
- **Bilder der Container** (`postgres`, die Basis von `Dockerfile.caddy`, ZAP)
  sind per Digest fest und veralten damit; Dependabot schlägt neue Fassungen vor
  (ZAP und die Dienst-Container der Workflows nicht). Eine hingenommene Lücke
  in `postgres` steht mit Ablaufdatum in `.github/trivy-operation.yaml`; Caddy
  prüft der Job `trivy-own-build` ohne Ausnahmen.
- **Verwalter setzen jedes Konto zurück**: Ein Verwalter kann Passwort und
  zweiten Faktor jedes Kontos zurücksetzen. Gedeckelt ist das durch die
  Anmeldung des Verwalters, eine Hinweis-Mail an den Inhaber
  und alle Verwalter und das Verwaltungsprotokoll; verhindern lässt es sich
  nicht, nur erkennen.
- **Updates der Android-App über Google Play**: Die App installiert keine Pakete
  selbst und verlangt `REQUEST_INSTALL_PACKAGES` nicht; die Prüfung des fertigen
  APK (`tools/manifest-permissions.txt`) ist rot, sobald die Berechtigung wieder
  auftaucht. Restrisiko: Wer das Play-Konto erbeutet oder die Environment `release` (dort liegen
  Upload-Schlüssel und Play-Dienstkonto), kann höchstens ein mit dem Upload-Schlüssel signiertes
  Bundle in einen Test-Track einliefern; in die Produktion hebt es erst der Inhaber in der Play
  Console, und den Upload-Schlüssel setzt Google auf Antrag zurück. Den App-Signaturschlüssel,
  dem der Server vertraut, erreicht über GitHub niemand: Er liegt nur bei Google und offline beim
  Inhaber. Seit nur noch Play ausliefert, gibt es keinen zweiten Weg auf die Geräte mehr, an dem
  ein veraltetes oder untergeschobenes APK hängen könnte; frühere GitHub-Releases mit APK bleiben
  unveränderlich stehen, bekommen aber keine neue Fassung.
- **Step-up ohne zweiten Faktor ist das Passwort**: Wer Sitzung und Passwort zusammen
  abgreift (Phishing-Seite, Schadsoftware im Browser), besteht den Step-up. Mit TOTP oder
  „Nur Passkey“ nicht. Ausgleich: Hinweis-Mail mit „Das war ich nicht – Konto sperren“ nach
  Passwortwechsel, abgeschaltetem Faktor und jedem neuen dauerhaften Zugang, die Mail an die alte Adresse mit „Das war ich
  nicht“, Bestätigungsbremse je Zugang und Konto mit Mail an den Inhaber.
- **Passkey als Step-up nur mit zweitem Faktor, auch in der App**: Wie in der Web-App
  bietet die App den Passkey im Step-up-Dialog an, sobald der zweite Faktor aktiv ist
  (Credential Manager mit den Optionen `second_factor` des Servers, rpId gegen die
  eingetragene Server-Adresse geprüft: `PasskeyStepUp.kt`, `StepUpGate`, `StepUpDialog`) —
  `PasskeyAddTest`. Ohne zweiten Faktor ist der Step-up das Passwort (siehe oben).
  Konto löschen gibt es auch in der App, mit demselben Step-up (Menü → Konto).
- **Passkey als Step-up-Beweis nur mit zweitem Faktor**: Anlegen und Löschen verlangen
  immer den Step-up (ohne TOTP das Passwort); als Beweis für einen Step-up zählt ein
  Passkey aber erst mit aktivem zweitem Faktor.
- **Der Verwalter-Notausgang** (zweiten Faktor eines Kontos entfernen) bleibt eine
  Übernahme durch einen Verwalter: wirksam erst nach 24 Stunden, mit Mail und Abbruchlink an
  das Konto, Mail an alle Verwalter und Eintrag im Verwaltungsprotokoll.
- **Signierter Sperrlink**: „Konto sperren“ gilt 7 Tage und einmal (nach einer Wiederherstellung
  aus der Sicherung fehlt der Vermerk des Verbrauchs: Die Zähler sind nicht gesichert); wer das Postfach des
  Inhabers liest, kann das Konto sperren (nicht übernehmen: zurück geht es nur über „Passwort
  vergessen“ an dasselbe Postfach).

### Ausgleichende Kontrollen im Überblick

| Restrisiko | Kontrolle, die es begrenzt | Wo geprüft |
| --- | --- | --- |
| Erbeutete Sitzung oder App-Token | Step-up für E-Mail, Passwort, 2FA, Konto löschen und jeden dauerhaften Zugang (Token, QR, Passkey, Haushalt); Leerlauf- und Höchstdauer; „andere beenden“; Sitzungsversion; App-Token mit Anfrageschlüssel nur mit Signatur des Geräts | `step-up-db`, `session-version-db`, `session-idle-db`, `request-proof-db` |
| Erbeutetes Passwort | zweiter Faktor (Pflicht für alle Konten, Vorgabe `REQUIRE_SECOND_FACTOR=all`), „Nur Passkey“, Tages- und Kontobremse, kein `voll`-Token aus dem Passwort allein | `second-factor-db`, `login-daily-limit-db`, `full-scope-token-db` |
| Unbemerkte Kontoänderung | Hinweis-Mails mit „Das war ich nicht“ (Adresse) und „Konto sperren“ (Passwort, 2FA, neuer Zugang, Haushalt) | `email-not-me-db`, `account-lock-db`, `account-lock-more-notices-db`, `access-hint-db` |
| Verwalter als Angreifer | 24-Stunden-Ankündigung, Mail an Ziel und alle Verwalter, anfügbares Verwaltungsprotokoll | `admin-takeover-db` |
| Bösartige Bilder | Kopfprüfung, sharp `limitInputPixels`, Jimp nur nach der Kopfprüfung | `image-pixel-limit` |
| Workflow-Angriffe (Lieferkette) | Actions per SHA, zizmor, Environments mit Freigabe nur von `main` | zizmor, `.github/scripts/release-guard.js`, `tools/release-paths.test.js` (App) |
| Schlüssel auf dem Rechner | Datenschlüssel ausserhalb von `data/`, wahlweise als Docker-Secret; Secrets nur als Dateien | `data-key-location`, `compose-secrets` |
| Netzprotokoll der App | nur im Debug-Build, ohne Rumpf, Abfrageteil und Token | `LogTest` |
