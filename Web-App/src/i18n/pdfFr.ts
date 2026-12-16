/** The French texts of the parts-list PDF, typed against the German ones. */
import type { PDF_DE } from './pdfDe';

export const PDF_FR: typeof PDF_DE = {
  locale: 'fr-CH',
  title: 'Liste de montage',
  sets: (numbers: string) => `Sets : ${numbers}`,
  summary: (types: number, total: string) => `${types} types de pièces · ${total} pièces au total`,
  noColor: '(Sans couleur)',
  number: 'Numéro',
  name: 'Désignation',
  quantity: 'Qté',
  page: (n: number) => `Page ${n}`,
  fileName: 'liste-de-pieces.pdf',
};
