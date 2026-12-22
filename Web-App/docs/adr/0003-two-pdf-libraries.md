# ADR 0003: Two PDF libraries

*[Deutsch](0003-two-pdf-libraries.de.md) · English*

**Status:** accepted. **Scope:** `src/vouchers`, `src/instructions/pdf`.

## Decision

`@cantoo/pdf-lib` reads and edits existing PDFs (voucher upload: count pages, split into
single pages, fill in the template). `pdfkit` creates the parts list and the PDF from
instruction images.

## Reasons

- pdfkit cannot open existing PDFs.
- pdf-lib keeps the whole document in memory and only writes it with `save()`; the parts list
  of a large collection has thousands of rows with images and is therefore streamed
  (`buildPdf` in `src/instructions/pdf/pdfDrawing.ts`).
- pdf-lib knows no text flow (wrapping within a column width, right alignment, page breaks);
  the parts list would have to rebuild that itself.
