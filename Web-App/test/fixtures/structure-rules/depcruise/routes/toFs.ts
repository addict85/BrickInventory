// expect: routes-no-file-system
import fs from 'node:fs/promises';
export const remove = (f: string) => fs.unlink(f);
