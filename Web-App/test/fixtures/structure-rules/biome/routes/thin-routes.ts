declare const res: { status(n: number): { json(b: unknown): void } };
export const refuse = () => res.status(400).json({});
