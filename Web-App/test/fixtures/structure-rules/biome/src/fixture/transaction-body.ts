declare const k: { db: { get(): Promise<void> }; transact(f: (t: unknown) => Promise<void>): Promise<void> };
export const run = () => k.transact(async t => {
  void t;
  await k.db.get();
});
