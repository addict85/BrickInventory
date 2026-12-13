/** The English texts of the parts-list PDF, typed against the German ones. */
import type { PDF_DE } from './pdfDe';

export const PDF_EN: typeof PDF_DE = {
  locale: 'en-GB',
  title: 'Build list',
  sets: (numbers: string) => `Sets: ${numbers}`,
  summary: (types: number, total: string) => `${types} part types · ${total} parts in total`,
  noColor: '(No colour)',
  number: 'Number',
  name: 'Name',
  quantity: 'Qty',
  page: (n: number) => `Page ${n}`,
  fileName: 'parts-list.pdf',
};
