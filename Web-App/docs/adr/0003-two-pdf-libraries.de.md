# ADR 0003: Zwei PDF-Bibliotheken

*Deutsch · [English](0003-two-pdf-libraries.md)*

**Stand:** angenommen. **Bereich:** `src/vouchers`, `src/instructions/pdf`.

## Entscheid

`@cantoo/pdf-lib` liest und bearbeitet vorhandene PDFs (Gutschein-Upload: Seiten zählen, in
Einzelseiten teilen, die Vorlage befüllen). `pdfkit` erzeugt die Teileliste und das PDF aus
Anleitungsbildern.

## Gründe

- pdfkit kann keine vorhandenen PDFs öffnen.
- pdf-lib hält das ganze Dokument im Speicher und schreibt es erst mit `save()`; die Teileliste
  einer grossen Sammlung hat Tausende Zeilen mit Bildern und wird deshalb gestreamt
  (`buildPdf` in `src/instructions/pdf/pdfDrawing.ts`).
- pdf-lib kennt keinen Textfluss (Umbruch in einer Spaltenbreite, rechtsbündig, Seitenwechsel);
  die Teileliste müsste das selbst nachbauen.
