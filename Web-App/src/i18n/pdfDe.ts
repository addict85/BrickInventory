/** Texts of the parts-list PDF; the job draws them in the language of the request that ordered it. */
export const PDF_DE = {
  locale: 'de-CH',
  title: 'Bauliste',
  sets: (numbers: string) => `Sets: ${numbers}`,
  summary: (types: number, total: string) => `${types} Teiletypen · ${total} Teile total`,
  noColor: '(Keine Farbe)',
  number: 'Nummer',
  name: 'Bezeichnung',
  quantity: 'Anz.',
  page: (n: number) => `Seite ${n}`,
  fileName: 'teileliste.pdf',
};
