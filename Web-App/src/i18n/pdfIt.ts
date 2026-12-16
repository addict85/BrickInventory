/** The Italian texts of the parts-list PDF, typed against the German ones. */
import type { PDF_DE } from './pdfDe';

export const PDF_IT: typeof PDF_DE = {
  locale: 'it-CH',
  title: 'Lista di montaggio',
  sets: (numbers: string) => `Set: ${numbers}`,
  summary: (types: number, total: string) => `${types} tipi di pezzi · ${total} pezzi in totale`,
  noColor: '(Nessun colore)',
  number: 'Numero',
  name: 'Descrizione',
  quantity: 'Qtà',
  page: (n: number) => `Pagina ${n}`,
  fileName: 'lista-pezzi.pdf',
};
