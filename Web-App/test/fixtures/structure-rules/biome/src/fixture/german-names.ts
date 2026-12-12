export const holeSet = (eingabe: string) => ({ sitzungsVersion: 1, reason: 'nicht_erreichbar', eingabe });
export const greeting = `Grüezi ${holeSet('x').reason}`;
export const allowed = 'figures';
