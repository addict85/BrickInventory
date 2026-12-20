import fs from 'node:fs';

export const present = (p: string) => fs.existsSync(p);
