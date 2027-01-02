# Glossary of the user interface

*[Deutsch](ui-glossary.de.md) · English*

Which word both apps show for which term. Whoever writes a user-facing text
(`Web-App/public/locales/*.js`, `Android-App/core-resources/src/main/res/values*/strings.xml`)
takes the word from this table; the glossary of the code (English identifiers) is in
`Web-App/docs/glossary.md`.

| Term | Deutsch | English | Français | Italiano | Meaning |
|---|---|---|---|---|---|
| Market price | Marktpreis | market price | prix du marché | prezzo di mercato | Price of **one piece** at the chosen price service, BrickLink or Brick Owl (new or used). With more than one copy it is labelled “per piece”. |
| Market value | Marktwert | market value | valeur marchande | valore di mercato | **Sum** of the market prices over all copies (finances, collection, widget). Never “value” alone. |
| Purchase price | Kaufpreis | purchase price | prix d’achat | prezzo d’acquisto | What a copy cost; one line per purchase. |
| Profit / loss (P/L) | Gewinn / Verlust, kurz G/V | profit / loss, P/L | gain / perte, G/P | guadagno / perdita, G/P | Market price minus purchase price; the short form only in narrow columns, with a tooltip and legend. |
| Set | Set | set | set | set | One set number in the collection, however many boxes. |
| Copy | Exemplar | copy | exemplaire | esemplare | One box of a set. “3 sets · 5 copies”: three numbers, five boxes. |
| Part | Teil | part | pièce | pezzo | An element from Rebrickable; the German name is translated word for word (`shared/part-words.json`). |
| Minifigure | Minifigur | minifigure | minifigurine | minifigura | The collection's “Minifigures” tile appears only from one upwards. |
| Instructions | Anleitung | instructions | notice | istruzioni | Building instructions as PDF. The “Instructions” tile appears only from one upwards. |
| Storage location | Lagerort | storage location | emplacement | ubicazione | |
| Wishlist | Merkliste | wishlist | liste de souhaits | lista dei desideri | “Wanted list” only for BrickLink's own file (XML). |
| Administrator | Administrator | administrator | administrateur | amministratore | Whoever runs the server; messages to users say “Please ask the administrator …”, operator details are collapsed. |
| Pair | Koppeln | pair | appairer | abbinare | Connect the app to the account via QR code; the short comparison is called “comparison code”. |

Rules

- Market price is always a price per piece, market value always a sum.
- “Sets” counts numbers, “copies” counts boxes; both apps show both numbers side by side.
- A figure without content (0 instructions, 0 minifigures) is not shown if it triggers no action.
- Deleting: what can be brought back (trash or “Undo”, e.g. set, part, minifigure,
  storage location) both apps delete without asking; afterwards a message with “Undo” appears. The Android app
  also deletes this way price alerts, own instructions, vouchers, purchases, received shares, crash reports and
  entries of the Brickset queue: the server only learns of it when the message ends without “Undo”. A confirmation
  question exists only for deletions without a way back (account, devices, passkeys, emptying the collection,
  permanently from the trash).
- Offline: the web app blocks changes as long as the server cannot be reached; the Android app
  queues them and sends them later. The web app's “Why?” hint says so.
- The dash in the web app's sentences is “ — ”; “–” stands only in ranges without spaces (3–32, A–Z). No space
  before “…”.
- Error messages do not begin with “Error:”; colour and icon already say that it is one.
