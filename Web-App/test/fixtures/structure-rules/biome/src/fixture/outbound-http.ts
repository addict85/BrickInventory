import https from 'node:https';
export const load = (n: number) => fetch(`https://example.org/${n}`);
export const pool = new https.Agent({ keepAlive: true });
