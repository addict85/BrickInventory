# Freigaben zum Ansehen

*Deutsch · [English](sharing.md)*

Ein Konto lädt eine Person ohne Konto per E-Mail ein. Sie sieht ausgewählte Bereiche der eigenen
Sammlung und kann nichts ändern. Code: `src/shares/`, Migration `0156-shares.sql`, Vertrag
`src/contract/shares.ts`, Gastseite `views/share.html` mit `public/js/share-main.js` und
`public/js/guest-app.js`, Besitzerseite
`public/js/views/shares/shares.js` (Menü → Freigaben). Bedrohungsmodell: `docs/SECURITY-DESIGN.md` (Abschnitt
„Freigaben zum Ansehen“).

## Ablauf

1. Das Konto legt eine Freigabe an: E-Mail, Name der Person, angezeigter eigener Name, Bereiche
   (`sets`, `parts`, `minifigs`, `wanted`, `finances`), „Kaufpreise zeigen“ (Vorgabe an; nur mit
   `finances`, sonst aus, was auch immer der Client schickt — `pricesShown()` in `src/shares/rules.ts` und
   `row_security_share_prices()` in der Datenbank),
   Gültigkeit (Vorgabe 90 Tage, höchstens 365). Gutscheine gibt es nicht als Bereich.
   Ohne Mailserver und `APP_BASE_URL` (`mailReady`) ist das Anlegen gesperrt (503
   `share_mail_not_ready`): Der Code erreicht den Gast nur per Mail. Eine Freigabe ist ein
   dauerhafter Zugang: Anlegen und Verlängern verlangen den Step-up-Beweis (Passwort, mit zweitem
   Faktor dessen Code oder ein Passkey; Web `withStepUp()`, App `StepUpGate`), und der Inhaber
   bekommt eine Hinweis-Mail mit „Das war ich nicht – Konto sperren“. Beide Namen stehen in der
   Einladungsmail und folgen der Regel der Gerätenamen (keine Adressen, Domains, Anführungszeichen).
2. Der Server mailt den Link. Er speichert nur den SHA-256 des Tokens; „Erneut senden“ erzeugt
   deshalb einen neuen Token, der alte Link gilt dann nicht mehr. Wie beim Widerruf enden auch die
   Gastsitzungen und ein offener Code: Bestätigte Geräte öffnen den neuen Link noch einmal.
3. Der Gast öffnet den Link. Die Seite liest den Token aus dem Fragment, nimmt ihn aus der
   Adresszeile und schickt ihn per POST. `GET /share` verbraucht nichts (Mail-Scanner).
4. `POST /api/v2/share/open` mailt einen achtstelligen Code (15 Minuten, fünf Versuche) an die
   eingeladene Adresse. Die Antwort ist immer `{ sent: true }`; nur ein bekannter Token einer
   widerrufenen oder abgelaufenen Freigabe bekommt 410.
5. `POST /api/v2/share/confirm` mit Token und Code öffnet eine Gastsitzung: im Browser ein Cookie
   `__Host-bim.share` (httpOnly, SameSite=Strict, Secure; ohne TLS `bim.share`), in der App ein
   `guest_token`. Das Cookie trägt das Gastgeheimnis mit AES-256-GCM verschlüsselt (Datenschlüssel,
   `encryptCookie()` in `src/infra/secret.ts`); ein veränderter oder unverschlüsselter Wert gilt
   als keine Sitzung (401 `share_session_invalid`).
6. Die Lese-Routen unter `/api/v2/share/…` laufen unter dem Freigabe-Nachweis der Datenbank
   (`prove_share()`): nur `SELECT`, nur die Zeilen der freigegebenen Bereiche, nie Gutscheine.

Widerruf löscht Gastsitzungen und offenen Code; ein abgelaufener oder widerrufener Link und jede
Gastsitzung antworten sofort mit 401/410. Verlängern gilt ab heute und weckt bestätigte Geräte
wieder auf. Eine Gastsitzung endet nach 30 Tagen ohne Nutzung, eine App-Sitzung ohne
Geräteschlüssel (ältere App) nach 7 Tagen. Sperrlink, Passwortwechsel,
„Passwort vergessen“, Deaktivieren und jedes andere Beenden aller Zugänge des Kontos widerrufen
alle seine Freigaben; ein deaktiviertes Besitzerkonto beendet die Freigabe auch für die Gastprüfung
(410 `share_revoked`). Eine widerrufene Freigabe verschwindet sofort aus der Liste des Besitzers; ihre
Zeile bleibt 90 Tage, damit ein Gast, der den Link noch öffnet, den Widerruf liest.

## API

Besitzer (angemeldet, Sitzung oder Token):

| Route | Wirkung |
|---|---|
| `GET /api/v2/shares` | `{ mail_ready, shares: Share[] }`; je Freigabe Status (`active`/`expired`), zuletzt geöffnet, Geräte, letzte Zugriffe (`code_sent`/`confirmed`/`opened`, `web`/`app`): die zehn neuesten Anmeldeereignisse und daneben die zehn neuesten Öffnungen |
| `POST /api/v2/shares` | `{ email, invitee_name, owner_name?, views[], show_purchase_prices?, valid_days?, language?, password?, code?, passkey? }` → `{ share }`, mailt den Link; Step-up (400 `current_password_required`/`second_factor_required` mit `step_up`), Namen sonst 400 `share_name_invalid`/`share_owner_name_invalid` |
| `POST /api/v2/shares/:id/extend` | `{ valid_days?, password?, code?, passkey? }` (Vorgabe 90) → `{ share }`; Step-up wie oben |
| `POST /api/v2/shares/:id/revoke` | → `{ share }` |
| `POST /api/v2/shares/:id/resend` | neuer Token, neue Mail → `{ share }`; höchstens 3 je Freigabe und Tag |

Einladungsmails (Anlegen und Erneut senden zusammen) sind je Konto auf 10 je Stunde und 30 je Tag
begrenzt (429 `too_many_requests`).

Gast (ohne Konto; offen am Eingang, im Vertrag `access` 'public' oder 'guest'):

| Route | Wirkung |
|---|---|
| `POST /api/v2/share/open` | `{ token, client? }` → `{ sent: true }`; gedrosselt je Adresse (20/h) und je Freigabe (5/h) |
| `POST /api/v2/share/confirm` | `{ token, code, client?, request_key? }` → `{ share, guest_token? }`; `guest_token` nur bei `client: "app"`, sonst Cookie; `request_key` nur von der App (P-256, SPKI, Base64), bindet die Sitzung ans Gerät; gedrosselt je Adresse (30/h) |
| `POST /api/v2/share/logout` | beendet die Gastsitzung dieses Geräts |
| `GET /api/v2/share/info` | `{ share: { owner_name, views, show_purchase_prices, expires_at, currency } }`, zählt als „geöffnet“, höchstens einmal je Gastsitzung und Stunde |
| `GET /api/v2/share/sets` · `parts` · `minifigs` · `wanted` | eigene Projektionen, `search`, `page`, `page_size`; die Filter und Sortierungen der Besitzerseite (Sets: `theme`, `sort`, nach Preis und Kaufdatum nur mit Kaufpreisen; Teile: `color`, `category`, `spare`, `order`, `exclude_manual`, `with_sets`; Figuren: `source`; Merkliste: `condition`, `sort`); ein nicht freigegebener Bereich ist 403 `share_view_not_allowed` |
| `GET /api/v2/share/stats` | die Zähler über der Sammlung; Teile und Figuren nur, wenn die Freigabe sie zeigt, sonst 0 |
| `GET /api/v2/share/parts/stats` · `colors` · `categories` · `manual` | Zähler, Farb- und Kategorienfilter, einzeln erfasste Teile (Kaufpreise nur mit „Kaufpreise zeigen“) |
| `GET /api/v2/share/minifigs/stats` · `manual` | dasselbe für Figuren |
| `GET /api/v2/share/sets/:setNumber` · `…/price-history` | ein Set mit seinen Anleitungen in der Reihenfolge des Besitzers (`instructions[]`: `id`, `description`, `url`, `has_file`, `manual`), `pnl_amount` (Marktpreis minus durchschnittlicher Kaufpreis wie `/sets/:setNumber/price`, nur mit „Kaufpreise zeigen“), sein Preisverlauf; ein Set, das die Freigabe nicht zeigt, ist 404 |
| `GET /api/v2/share/sets/:setNumber/acquisitions` | die Käufe des Sets: Tag, Zustand, Anzahl, Preis, Währung, geschätzt; leer ohne „Kaufpreise zeigen“ |
| `GET /api/v2/share/sets/:setNumber/instructions/:id` | das PDF einer Katalog-Anleitung mit `has_file` (Anhang, Range-Anfragen; nur die erste Anfrage zählt gegen das Gastbudget) |
| `GET /api/v2/share/sets/:setNumber/uploads/:id` | die Datei einer eigenen Anleitung des Besitzers (`manual`, `has_file`) zu diesem Set, sonst 404; wie oben |
| `GET /api/v2/share/wanted/:setNumber` | die Einträge eines gewünschten Sets, sein Preisverlauf und ein Katalogblock (`theme_name`, `num_parts`, `minifigs`, `bricklink_url`, `price_comparison_url`) aus den Tabellen des Servers |
| `GET /api/v2/share/finances` | Marktwert, Verlauf, Sets mit Marktpreis (für die App); Kaufpreise, Einstand und Gewinn nur bei „Kaufpreise zeigen“, sonst `null` |
| `GET /api/v2/share/finances/sets` · `parts` · `minifigs` | die Bewertung wie `/finance/valuation` des Besitzers, ohne `page_size` alle Zeilen; `search`, `sort` (`name`, `value`, mit Kaufpreisen auch `purchase`, `pnl`); Käufe, Kaufpreise und Gewinn nur mit „Kaufpreise zeigen“ |
| `GET /api/v2/share/finances/overview` | Karten und Wertkurve wie `/finance/overview` (`period`); was nur Kaufpreise ergeben, ist `null` oder 0 |

Die Antworten haben die Form der Besitzerrouten (dieselben Feldnamen), jedes Feld einzeln benannt;
die älteren Felder der App bleiben. Nur die Wertkurve (`/finances/overview`, `/finances`) zählt als
teure Anfrage gegen das kleinere Budget.

Die App schickt die Gastsitzung als `Authorization: Share <guest_token>`. Beim Bestätigen legt sie
einen eigenen Schlüssel je Freigabe an (EC P-256 im Keystore, ohne Attestierung) und schickt den
öffentlichen Teil als `request_key`; jede weitere Anfrage dieser Sitzung trägt dann
`X-Request-Proof` wie ein gebundenes App-Token (Migration 0163, `src/shares/guest.ts`). Ein vom
Gerät kopierter `guest_token` öffnet so nichts. Sitzungen älterer Apps ohne Schlüssel gelten weiter,
enden aber nach 7 Tagen ohne Nutzung, und der Besitzer sieht sie als `unbound_devices`; ab
`REQUEST_PROOF_REQUIRED_FROM` enden sie, und eine App-Bestätigung ohne Schlüssel wird abgelehnt.
Bilder (`/images/…`, `/api/v2/img-proxy`) nehmen Cookie und Kopfzeile ebenso. Über den Bild-Proxy
holt ein Gast nur Adressen, die eine Antwort seiner Freigabe genannt hat (sonst 403): Der Server
merkt sich die Bildadressen jeder Gastantwort vor dem Versand (`share_image_grants`, Migration 0160);
am Client ändert sich nichts. Das Budget zählt je Freigabe.

## Gastseite

Die Gastseite ist die Seite des Besitzers: `views/share.html` setzt sich wie `index.html` aus den
Vorlagen unter `views/` zusammen (`scripts/build-frontend.js`), mit dem Kopf der Freigabe (Sprache,
„Auf diesem Gerät beenden“, Gültigkeit, „In der App öffnen“), Code-Schritt und Ende. Nach dem Code
lädt `share-main.js` den Teil `guest-app.js`; der startet die Ansichten, Dialoge und den Router des
Besitzers (`guestShown` statt `appShown`, damit nichts des Kontos anläuft). Gleich bleiben Kacheln,
Tabellen, Filter, Sortierung, das Nachladen am Listenende, die Detaildialoge und die Adressen
(`#/sammlung`, `#/teile` …).

- `<html data-guest>` (`core/share-mode.js`): Die Module der Besitzerseite zeichnen dann lesend,
  etwa die Anzahl als „×2“, Käufe ohne „Kaufpreise bearbeiten“, keinen Lagerort, keinen Preisalarm,
  einen erfassten Teil im Dialog eines Set-Teils.
- Jede Leseanfrage geht über die Tabelle in `generic/guest-api.js` an ihre Gastroute; was dort
  fehlt und jedes Schreiben beantwortet `generic/api-raw.js` auf der Seite mit 403, ohne Anfrage.
  401 und 410 zeigen das Ende der Freigabe.
- `generic/read-only.js` blendet aus, was schreibt (dieselbe Regel wie das Sperren ohne Netz,
  `writes()` in `generic/connection.js`), dazu jeden Bereich `data-owner-only` in den Vorlagen
  (Erfassen, Import, Kontenwahl, Fusszeilen der Dialoge, Katalog und „Mehr“).
- `data-share-view` an Leiste, Sammlungsumschalter und Zählern blendet aus, was die Freigabe nicht
  zeigt; `data-share-prices` (Gewinnkarte, Kaufpreise und Preisspanne, Sortierung nach Preis) ohne
  „Kaufpreise zeigen“. Eine Adresse eines nicht gezeigten Bereichs öffnet den ersten gezeigten.

Ein Gast mit „Sets“ sieht im Set-Dialog dieselben Anleitungen wie der Besitzer: die Katalogdaten
(`shared_instructions`, je Set für alle Konten gleich) und danach die eigenen des Besitzers
(Tabelle `instructions`, `manual: true`; Uploads unter `data/uploads/`, wo nur eigene Anleitungen
liegen, gemerkte Links nur mit `url`). Die Nummern beider Tabellen können gleich sein, deshalb hat jede ihre Dateiroute. Das PDF
öffnet im Betrachter der App: im Web über die Gastroute (Cookie), in der App über dieselbe Route
mit der Gastsitzung, nur im Speicher (memfd, höchstens 64 MB) wie ein Gutschein-PDF, damit nichts
einer Freigabe auf dem Gerät bleibt. Gutscheine sieht ein Gast nie. Fehlercodes: `share_revoked`,
`share_expired` (410), `share_session_invalid` (401), `share_code_invalid` (400),
`share_view_not_allowed` (403), `too_many_requests` (429).

## Link und Übergabe an die App

Link in der Einladung:

```
https://<APP_BASE_URL-Host>/share#t=<token>[&fp=<fingerabdruck>]
```

- `t`: 32 Zufallsbytes, base64url (43 Zeichen).
- `fp`: nur bei einer internen CA (`CA_CERTIFICATE`) und `https`-Basis, wie `fp` im QR-Code der
  Kopplung: Base64 des SHA-256 über den öffentlichen Schlüssel (SPKI) der Wurzel,
  prozentkodiert (`encodeURIComponent`). Mit öffentlichem Zertifikat fehlt `fp`, die App vertraut
  dann dem System. Für die App gelten die Regeln der QR-Kopplung (AS-2): kein Pin ohne Bestätigung;
  ist die Kette öffentlich gültig, muss `fp` zu ihr passen.

Auf Android bietet die Gastseite vor dem Code-Schritt „In der App öffnen“ an, mit genau diesem
Verweis (Paket der Release-App `ch.brickinventoryapp`):

```
intent://share/<host[:port]>?h=<handoff>[&fp=<fp>]#Intent;scheme=brickinventory;package=ch.brickinventoryapp;S.browser_fallback_url=<encodeURIComponent(https://<host[:port]>/share#t=<token>[&fp=<fp>]&web=1)>;end
```

`<handoff>` holt die Seite unmittelbar davor mit `POST /api/v2/share/handoff`: der Token, mit dem
Datenschlüssel versiegelt (`encryptCookie`, Zweck `share-handoff`), zwei Minuten gültig. Die App tauscht
ihn mit `POST /api/v2/share/handoff/redeem` gegen den Token, genau einmal (`src/shares/handoff.ts`).
Eine andere App, die das Schema ebenfalls anmeldet, bekäme so nur einen verbrauchten oder abgelaufenen
Verweis. Zusätzlich gehört die Freigabe dem ersten App-Gerät, das ihren Code bestätigt
(`shares.bound_request_key`, Migration 0193): ein anderes Gerät und der Browser bekommen danach
`share_bound_elsewhere` (403), bis der Besitzer einen neuen Link schickt („Erneut senden“ setzt die
Bindung zurück).

Kam der Token frisch aus dem Fragment (Link aus der Einladung), ruft die Seite denselben Verweis
einmal selbst auf, ohne Tippen (`location.replace`), nur mit `tried=1` statt `web=1` in der
Rückfall-Adresse. Das geschieht gleich beim Laden, vor `GET /share/info`, und auch mit bestehender
Gastsitzung: ein Telefon, das den Link schon einmal im Browser bestätigt hat, soll trotzdem die App
öffnen. Mit bekanntem Token bietet auch die Web-Ansicht den Knopf an.

- Chrome (`ExternalNavigationHandler`, `RedirectHandler`) lässt eine Navigation ohne Geste nur
  dann zu einer App, wenn die Navigationskette von einer anderen App kam (Link in der Mail-App,
  auch Custom Tab) oder mit einer Geste begann, höchstens 15 Sekunden alt ist und kein Neuladen
  oder Zurück enthält. Sonst und ohne installierte App lädt Chrome die Rückfall-Adresse im Tab.
  Geprüft ist nur der Quelltext von Chromium und das Verhalten der Seite in Headless Chrome
  (`test/shares/share-handover-browser.test.js`), nicht auf einem Gerät.
- Die Seite mit `tried=1` versucht es nie wieder und zeigt den Knopf; die Rückfall-Adresse
  unterscheidet sich nur im Fragment, `hashchange` lädt die Seite neu. Ohne Rückfall-Adresse
  schickte Chrome bei fehlender App in den Play Store.
- Kein Versuch nach Neuladen, Tab-Wiederherstellung oder Rückkehr aus der App (das Fragment ist
  dann weg), mit `web=1`, auf iPhone und Desktop.

- Android baut daraus ein `ACTION_VIEW` mit den Daten
  `brickinventory://share/<host[:port]>?h=<handoff>[&fp=<fp>]` und dem festen Paket; nur die echte
  App kann es empfangen. Es nimmt der bestehende Link-Filter der App (`LinkEntryPoint`, Host
  `share`); einen https-Filter gibt es nicht, er müsste jeden Host annehmen.
- Der App-Link trägt keinen Token, nur den einmaligen Verweis (`h`); ältere Seiten mit `t=` öffnen
  weiterhin. Mail-Link und Rückfall-Adresse behalten das Fragment. Der Verweis hat genau ein `#`;
  `Intent.parseUri` sucht die Extras ab dem letzten, deshalb ist die Rückfall-Adresse
  vollständig prozentkodiert.
- Ist die App nicht installiert, öffnet Chrome `S.browser_fallback_url`; nach dem Knopf sagt
  `web=1` der Seite, die App nicht erneut anzubieten. Der Gast bleibt in der Web-Ansicht.
- In der App (`feature-share`, siehe `Android-App/docs/APP-LINKS.md`): `AppLink.Share` prüft
  Host (nur Name oder IP, optional Port, kein userinfo) und Token-Form; der Server ist immer
  `https://<host[:port]>`. Dann `POST /api/v2/share/open` mit `client: "app"`, Code-Eingabe,
  `POST /api/v2/share/confirm` mit `client: "app"`; den `guest_token` verschlüsselt ablegen,
  getrennt vom Anmelde-Token, Daten nur im Speicher halten. Mit `fp` pinnt die App die Wurzel
  (Regeln der QR-Kopplung), ohne `fp` gilt das Systemvertrauen. 410 zeigt einen Hinweis und
  bietet „Entfernen“ an (das ruft `POST /api/v2/share/logout` und löscht den Zugang), 401 verlangt
  den Link aus der Einladung neu, 403 blendet den Bereich aus. Mehrere Freigaben, auch von
  verschiedenen Servern, stehen in der App unter „Mit mir geteilt“.
- Die Ansicht einer Freigabe in der App ist wie im Web die des Besitzers: dieselbe Leiste (nur mit den
  freigegebenen Bereichen), derselbe Umschalter Sets | Teile | Figuren, dieselben Kacheln, Filter,
  Sortierungen, Zähler und Detailseiten aus `core-ui` (Paket `uiinventory`), ohne Erfassen, Ändern und Löschen.
  Bilder lädt ein eigener Bildlader nur über die Gastsitzung in den Speicher, ohne Plattencache.

Eine Debug-App (`ch.brickinventoryapp.debug`) bekommt die Übergabe nicht; sie öffnet Links von Hand.
