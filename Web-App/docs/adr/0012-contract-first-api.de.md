# ADR 0012: Vertrag zuerst – Zod, OpenAPI, Kotlin

*Deutsch · [English](0012-contract-first-api.md)*

**Stand:** angenommen. **Bereich:** `src/contract`, `scripts/generate/contract.js`, Android
`core-contract`.

## Entscheid

Jede Route steht zuerst im Vertrag (`src/contract/*.ts`, Zod): Pfad, Zugriff, Eingabe, Antwort,
Eigenschaften wie `conditional`, `precondition`, `legacy`. Daraus erzeugt `npm run contract`
`docs/openapi-v2.json`, `frontend-types/contract.d.ts`, die Kotlin-Typen und Retrofit-Schnittstellen
der App und `shared/app-interface.json`; die CI ist rot, wenn danach etwas abweicht. Der Router prüft
die Eingabe gegen den Vertrag und registriert nur Routen, die dort stehen.

## Gründe

- Server, Weboberfläche und App lesen dieselbe Quelle; eine Feldänderung bricht beim Erzeugen, nicht im
  Betrieb.
- Zod ist zugleich Laufzeitprüfung und Typ; OpenAPI allein wäre nur Beschreibung.
- Die erzeugten Kotlin-Typen ersparen handgeschriebene DTOs in der App.

## Folgen

Eine neue Route beginnt mit dem Vertragseintrag, danach `npm run contract`. Veraltete Felder tragen
`deprecated` und einen `compat`-Eintrag; ganze Routen für alte Clients `legacy` mit Sunset
([ADR 0006](0006-wire-names-outside-the-rule.de.md) für Leitungsnamen).
