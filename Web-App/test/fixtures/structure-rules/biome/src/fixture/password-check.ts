declare const bcrypt: { compare(a: string, b: string): boolean };
export const same = (a: string, b: string) => bcrypt.compare(a, b);
