# Leitfaden für Prüfende

*Deutsche Zusammenfassung · Original: [REVIEW-GUIDE.md](REVIEW-GUIDE.md) (englisch)*

- **Wie geprüft und benotet wird** (Skala, Checklisten, Messbedingungen, Ergebnistabelle):
  [REVIEW-STANDARD.de.md](REVIEW-STANDARD.de.md). Das ist verbindlich.
- **Wo was steht** (Architektur, Sicherheitsentscheide mit Code und Test, Budgets und Messwerte):
  [REVIEW-GUIDE.md](REVIEW-GUIDE.md).
- **Sicherheit auf wenigen Seiten:** [SICHERHEIT.md](SICHERHEIT.md); vollständig
  [SECURITY-DESIGN.md](SECURITY-DESIGN.md).

## Demo starten

```bash
cd Web-App
npm ci --ignore-scripts && npm rebuild esbuild && npm run build
docker run -d --name bim-demo-pg -e POSTGRES_PASSWORD=demo -p 5432:5432 postgres:18-alpine
DEMO_DATABASE_URL=postgres://postgres:demo@127.0.0.1:5432/postgres npm run demo
```

Die Demo läuft unter `http://localhost:3000`. Konten: `demo` (300 Sets), `leer` (leere Zustände) und
`admin` (mit zweitem Faktor; der Code steht auf der Konsole). Passwort: `Demo-Passwort-2026`.
