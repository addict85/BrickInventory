// biome-ignore lint/plugin/german-identifiers: this fixture plants german-names.grit, whose stems overlap
export const holeSet = (eingabe: string) => ({ sitzungsVersion: 1, reason: 'nicht_erreichbar', eingabe });
// biome-ignore lint/plugin/german-identifiers: as above
export const greeting = `Grüezi ${holeSet('x').reason}`;
export const allowed = 'figures';
