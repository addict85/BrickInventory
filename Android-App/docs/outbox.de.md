# Offline-Ausgang (Outbox)

*Deutsch · [English](outbox.md)*

Wie die App Änderungen ohne Netz annimmt und später an den Server bringt. Code:
`core-offline` (`OutboxQueue`, `Outbox`, Room-Tabelle `outbox`), `core-data-sync`
(`Reconcile`, `ServerSender`, `OutboxWorker`; die Anfragen und die Einordnung der Antwort
`SendOutcome` teilt es mit den Repositories in `core-data`), Hinweise in `core-state`
(`OutboxNotifier`).

## Annehmen

- Eine Änderung (`Editing`: Menge, neues Set/Teil/Figur, Bearbeiten, Löschen,
  Merkliste) wird mit `OutboxQueue.buffer()` eingereiht und **sofort lokal
  angewandt**, beides unter der Sperre der betroffenen Liste und in einer Room-Transaktion: Wer die Liste liest
  oder nach einem Prozesstod neu startet, sieht beides oder keins.
- **Online** geht die Änderung direkt hinaus, liegt aber vorher mit der Marke `direct` (Fassung 9) im Ausgang: Sie zählt
  nirgends und wird nicht gesendet und geht mit der Antwort des Servers. Ohne Antwort wird sie ein gewöhnlicher
  wartender Posten. Stirbt der Prozess während des Versuchs, macht das der nächste Start oder die nächste Anmeldung
  (`recoverAttempts`). Eine Sitzung, die dabei endet (401), gilt als keine Antwort. Geprüft: `WriteOutlivesScreenTest`.
- Der Ausgang gehört einem Bereich (Konto auf einem Server). Ohne Anmeldung gibt es
  keinen Bereich, dann wird nichts angenommen. Läuft eine Sitzung ab, bleibt das nicht Gesendete unter dem Bereich
  seines Kontos; ein anderes Konto sieht und sendet es nicht, und es geht hinaus, sobald sich dasselbe Konto wieder
  anmeldet. Wer sich selbst abmeldet, für den versucht die App zuerst zu senden, nennt dann die Anzahl und gibt sie mit
  „Trotzdem abmelden“ auf.
- Abgelegt wird die eigene Form (`InitialForm`), nie die Server-Anfrage; eine
  unverträgliche Änderung des Formats bekommt eine neue Fassung daneben
  (INVARIANTEN.md, „Offline-Ablage“).

## Reihenfolge

- Gesendet wird in der Reihenfolge des Einreihens (`ORDER BY id`), je Bereich und
  **je Eintrag** (`orderKey`: Liste und Set-, Teil- oder Figurnummer): Änderungen
  desselben Eintrags kommen nie in anderer Reihenfolge an.
- Antwortet der Server für einen Posten „später“ (kein Netz, Zeitüberschreitung,
  5xx, 401, 408, 429), bleibt er stehen, und die Posten **desselben Eintrags**
  dahinter warten; Änderungen anderer Einträge gehen weiter. Sonst könnte „Menge −1“
  vor „Set anlegen“ ankommen, aber ein hängender Posten hielte nicht mehr den ganzen
  Ausgang bis zu 58 Stunden auf. Zwei „später“ verschiedener Einträge nacheinander
  (einzeln gesendet) oder ein ganz gescheiterter Stapel beenden den Lauf: Dann ist
  das Netz oder der Server weg, nicht ein Eintrag.
- **Stapel:** Der erste wartende Posten jedes Eintrags geht zusammen in einer Anfrage
  hinaus (`POST /api/v2/outbox/batch`, höchstens 50). Jeder Posten trägt dort die
  Einzelanfrage, für die er steht (Methode, Pfad samt Query, Rumpf, `If-Match`) und
  seinen eigenen Idempotency-Key; der Server prüft und führt ihn wie die Einzelanfrage
  aus und antwortet je Posten mit Status und Rumpf (`routes/api/outbox.ts`,
  `src/idempotency/http/batch.ts`). Der
  nächste Posten desselben Eintrags folgt in der nächsten Anfrage, nachdem der
  vorige seine neue Fassung weitergegeben hat. Ein älterer Server ohne die Route
  (404) bekommt die Posten einzeln, als dieselbe Anfrage (`batchItem`, eine Zuordnung für beides). Dass sie der
  Anfrage gleicht, die das Repository online stellt, prüft `OutboxRequestTest` für jede Art von Änderung; sonst
  erkennte der Server eine Wiederholung nicht. Geprüft auch: `OutboxBatchTest`, `BatchItemsTest`,
  `Web-App/test/parts/outbox-batch-db.test.js`.
- Ein Lauf hält eine Sperre: Worker und App senden nie denselben Posten doppelt.
  „Verwerfen“, „Erneut versuchen“ und das Aufgeben eines gehaltenen Postens nehmen
  die Sperre der Ausgangsschritte, nie die des Netzaufrufs.
- Auch der Übergang direkt → gepuffert hält die Reihenfolge: Schreibvorgänge eines
  Speichers laufen nacheinander (`OfflineStore.serialized`). Die Prüfung „wartet
  etwas?“, das Lesen der Basiszeile samt Fassung, der Direktversuch und das
  allfällige Puffern geschehen in einem Zug. Ein zweiter Schreibvorgang wartet, bis
  der erste angekommen oder eingereiht ist; er überholt ihn nicht und schickt nicht
  dieselbe Fassung noch einmal (sonst hielte die App einen Konflikt gegen die eigene
  Änderung). Geprüft: `DirectWriteOrderTest`.
- **Was einem Set fehlt** (`Editing.SetMissing`, `PUT /sets/{n}/missing-parts`), geht als ganze Liste hinaus, darum
  wartet nur die neuste eines Sets: Beim Einreihen gehen ältere desselben Sets aus dem Ausgang und aus „Nicht
  übernommen“, und von einer inzwischen ersetzten bleibt nach der Antwort nichts. Bei zwei Geräten gilt, wer zuletzt
  schreibt. Keine abgelegte Liste zeigt sie; das Set-Detail zählt mit, was hier wartet
  (`MissingPartsRepository.observeUnsent`). Ein 404 (Set weg oder älterer Server) gilt als angekommen. Ein Stapel fasst
  höchstens rund 2000 Zeilen solcher Listen, weil der Server 256 KB je Anfrage liest (`inOneBatch`). Geprüft:
  `OutboxStepsTest`, `MissingPartsRepositoryTest`, `OutboxBatchTest`.
- **Wann:** Eine Änderung und der Start der App planen einen Lauf. Einen, der im Backoff wartet (bis fünf Stunden),
  ersetzt er, einem laufenden folgt er. „Jetzt senden“ in der Leiste sendet sofort (`OutboxState.sendNow`); das und der
  erste Lauf eines Auftrags zählen nicht als Versuch. Geprüft: `OutboxPlanTest`.
- Vor jedem Senden prüft der Lauf, ob der Bereich noch derselbe ist: Nach einem
  Kontowechsel ginge der Posten sonst unter dem fremden Token hinaus. Die Anfragen tragen dazu die Sitzung,
  zu der sie gehören (`SessionBound`): Wechselt das Konto zwischen dieser Prüfung und dem Senden, lässt die Netzsperre
  sie nicht hinaus. Geprüft: `ReconcileSendTest`, `SessionBoundTest`.
- Geprüft: `ReconcileOnRoomTest` („random edits reach a fake server in order, each
  once“) spielt je Startwert zufällige Änderungen gegen einen Server, der zufällig
  „später“, „angenommen“ oder „angenommen, Antwort verloren“ sagt.

## Konflikte

Der Server ist die Quelle der Wahrheit; die App rechnet nicht gegen.

- **Angenommen** (2xx, auch ohne Rumpf): Der Posten geht aus dem Ausgang. Die lokale
  Zeile zeigt die Änderung schon; sie übernimmt nur, was der Server dazu weiss
  (`ServerSender.adoptAccepted`): die neue Fassung bei Bearbeitungen, die Server-Zeile
  des Sets bei Mengen, nichts bei Löschungen. Ein neuer Eintrag (Teil, Figur,
  Merkliste), dessen Name, Bild und Preise erst der Server kennt, lädt seine Liste neu. Ebenso eine Bearbeitung,
  deren Zeile nicht mehr die Fassung trägt, auf der sie gemacht wurde: Dazwischen kam eine Aktualisierung. In beiden
  Fällen gehen zuerst die Tags der Liste, weil diese Aktualisierung die Änderung über eine Liste gelegt haben kann,
  die sie schon enthielt. Geprüft: `RefreshBeforeAcceptTest`.
  Legt der Server ein neues Set an, merkt sich derselbe Schritt seine Nummer
  (`CreatedSet`, in `stock` wie die verworfenen Hinweise); danach ersetzt die
  Server-Zeile die lokale Kachel, und erst dann wird der Eintrag vergessen. Stirbt der
  Prozess dazwischen, holt der nächste Lauf das zuerst nach. Geprüft:
  `ReconcileAfterDeathTest`.
- **Abgelehnt** (4xx ausser 401/408/429, oder `success: false`): Wiederholen ändert
  nichts. Der Posten wird **verworfen** (`discarded`, siehe unten), die lokale
  Liste vom Server neu geladen — die lokale Wirkung verschwindet damit.
- **Löschen** eines Eintrags, den der Server nicht (mehr) kennt (404), gilt als
  angenommen: Das Ziel „weg“ ist erreicht.
- Zwei Geräte ändern dasselbe: Mengen sind Deltas (`quantity_delta`), sie addieren
  sich auf dem Server. Für Felder (Preis, Zustand, BrickLink-Nummer) und das Löschen
  manueller Teile und Figuren gilt **optimistische Nebenläufigkeit**:
  - Die Listen tragen je Eintrag `version` (Server: Migration 0147, eine Sequenz,
    von Triggern bei jeder Änderung des Eintrags und seiner Erwerbe weitergezählt).
  - Beim Einreihen merkt sich die Änderung die Fassung, auf der sie gemacht wurde
    (`Editing.base`), und schickt sie als `If-Match`. Geht eine eigene Änderung
    durch, bekommen die nachfolgenden desselben Eintrags die neue Fassung aus der
    Antwort (`Outbox.accept`) — die eigene Änderung ist kein Konflikt. Entfernen
    des angenommenen Postens und Umstellen der Nachfolger sind **ein** Schritt (eine
    Room-Transaktion): Ein Prozesstod dazwischen liesse die Nachfolger auf der alten
    Fassung zurück.
  - Der Server lehnt mit **409 `edit_conflict`** ab, wenn die Fassung veraltet ist
    **und** die Änderung etwas überschreiben würde, das jetzt anders dasteht; ein
    positives Delta allein addiert sich weiter. Der Rumpf trägt unter `current` den
    Eintrag, wie die Liste ihn zeigt.
  - Die App verwirft einen Konflikt nicht, sondern **hält** ihn (Room-Tabelle
    `outbox_held`, Fassung 5) und lädt die Liste neu. Die Leiste „Nicht übernommen“
    öffnet die Liste mit „Server-Stand ansehen“ (Server und eigene Werte der
    geänderten Felder), „Meine Änderung trotzdem übernehmen“ (neu eingereiht auf der
    Fassung des Servers, mit neuem Schlüssel) und „Verwerfen“. Das erneute
    Einreihen (`Outbox.requeue`) entnimmt den gehaltenen Posten und reiht ihn in
    **einer** Transaktion ein, unter der Sperre der Liste samt lokaler Anwendung:
    Nach einem Prozesstod steht er entweder noch unter „Nicht übernommen“ oder im
    Ausgang, nie in keinem von beiden. Geprüft: `OutboxStepsTest`.
  - Der direkte Versuch (online, nichts wartet) hält einen Konflikt genauso
    (`directWithPrecondition`) und lädt die Liste neu; die Meldung kommt einmal, vom
    `OutboxNotifier`, nicht zusätzlich vom Bildschirm. Geht er durch, übernimmt die
    lokale Zeile die Fassung der Antwort, sonst kollidierte die nächste Änderung
    mit dieser.
  - Ohne `If-Match` (ältere Apps) gilt weiter: wer zuletzt ankommt. Die
    Web-Oberfläche schickt `If-Match` seit sie die Fassung kennt.
- Eine Ablehnung, die ein späterer Versuch überwinden kann (403, 409, 423, oder nie
  beurteilt nach `MAX_ATTEMPTS`), wird zusätzlich gehalten und bietet „Erneut versuchen“.
  Ein Posten, der zu alt für seinen Schlüssel ist, wird ohne Senden gehalten
  (siehe „Idempotency-Key“).

## Listen abgleichen

- Die sechs Offline-Listen (Sets, Merkliste, Teile, manuelle Teile, Figuren, manuelle
  Figuren) holt die App bedingt (`refreshTagged`): Jede Seite geht mit dem ETag hinaus,
  aus dem die gespeicherte Liste entstand (Room-Tabelle `stock_tag`, Fassung 8).
  Antworten alle Seiten 304, bleibt die Liste unberührt, nur der Stand („Offline – Stand
  von …“) rückt vor. Jede Seite trägt die Gesamtzahl, ein gewachsener Bestand ändert
  also jeden Tag.
- Eine Aktualisierung legt die wartenden Änderungen wieder über die Liste des Servers, einen Schritt aber nur über eine
  Zeile auf der Fassung der Änderung: Bei einer neueren kann der Server ihn schon verbucht haben.
- Verlässt ein Posten den Ausgang **ohne** Annahme (Konflikt, Ablehnung, verworfen, zu
  alt, unlesbar), trägt die lokale Liste noch seine Wirkung, die der Server nie hatte.
  Dann vergisst die App die Tags dieser Liste (`ListTags.forget`), und der nächste Abgleich
  holt sie ganz statt „unverändert“ zu hören.

## Verworfen (`discarded`)

- Erst wird der Hinweis gespeichert (`rememberDiscarded`: Ziel, Meldung des
  Servers, HTTP-Code), dann der Posten entfernt: Stirbt der Prozess dazwischen,
  bleibt der Hinweis.
- Ein Posten, der 20-mal „später“ bekam (`MAX_ATTEMPTS`, mit dem Backoff von
  WorkManager höchstens etwa 58 Stunden), wird ebenfalls verworfen.
- Ein unlesbarer Posten (altes oder kaputtes Format) wird beim nächsten Lauf als
  verworfen gemeldet (`DiscardedItem.unreadable`), nie still gelöscht und nie zum Blocker.
  Dasselbe gilt für einen unlesbaren gehaltenen Posten, der entnommen wird.
- Ist die Meldungswarteschlange voll, wartet der Hinweis, bis eine andere Meldung
  weggeräumt ist, statt verloren zu gehen (`MessageChannel.offer`).
- Die App zeigt jeden verworfenen Posten einmal an (`OutboxNotifier`); nach dem
  Quittieren (`acknowledgeDiscarded`) ist er weg.

## Idempotency-Key

- Der Schlüssel entsteht **vor** dem ersten Versuch (`OutboxQueue.newKey()`), auch
  für einen direkten Versuch, der dann im Ausgang landet: Direktversuch und
  Wiederholung tragen denselben.
- Jede Wiederholung schickt denselben Schlüssel (Kopf `Idempotency-Key`). Der
  Server (`Web-App/src/idempotency`) liefert für einen bekannten Schlüssel die
  gespeicherte Antwort (`Idempotent-Replay: true`) ohne zweite Wirkung; derselbe
  Schlüssel mit anderem Inhalt ist ein 422. Geprüft end-to-end in
  `Web-App/test/security/idempotency-replay-db.test.js`.
- Lebensdauer: Der Server hält Schlüssel **72 Stunden** (`EXPIRY_HOURS`), die App
  versucht höchstens etwa 58 Stunden (`MAX_ATTEMPTS` Läufe, Backoff ab
  `OutboxWorker.BACKOFF_SECONDS`, verdoppelt bis zur Obergrenze von WorkManager).
  Jede Wiederholung trifft also noch auf den gespeicherten Schlüssel. Beide Werte
  hängen an `shared/idempotency.json`: `Web-App/test/security/idempotency-db.test.js` hält
  `EXPIRY_HOURS` daran, `OutboxRetryWindowTest` rechnet die Versuchsdauer der App
  nach und verlangt, dass sie kürzer ist. Wer `MAX_ATTEMPTS` oder den Backoff
  erhöht, sieht dort rot und hebt zuerst den Wert in `shared/`.
- Versuche allein reichen nicht: Zeit, in der WorkManager gar nicht läuft (kein
  Netz, Standby-Bucket, gesperrtes Gerät), zählt keinen Versuch. Darum misst
  `Reconcile` vor jedem Senden auch das **Alter** des Postens (`now - created` auf
  der Uhr der Ablage, die ihn datiert hat). Ist er älter als `keyExpiryHours` minus
  `Reconcile.SAFETY_HOURS` (6 Stunden Reserve für Uhrabweichung und langsames
  Senden), geht er nicht mehr hinaus, sondern wird **gehalten** (`HeldItem.expired`).
  Die Liste „Nicht übernommen“ zeigt ihn als „zu alt, bitte prüfen“ mit „Als neue
  Änderung senden“ (neu eingereiht mit neuem Schlüssel und neuem Datum) und
  „Verwerfen“. Der Wert kommt aus `shared/idempotency.json` als
  `BuildConfig.IDEMPOTENCY_KEY_EXPIRY_HOURS` (`core-data-sync/build.gradle.kts`).
  In Room liegt die Markierung in der Spalte `message` (`EXPIRED_MARK`), ohne neue
  Schemafassung. Geprüft: `OutboxKeyExpiryTest` (ein 73 Stunden alter Posten wird
  gehalten, nicht gesendet).
