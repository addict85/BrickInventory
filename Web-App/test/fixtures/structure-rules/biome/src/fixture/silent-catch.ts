export function attempt(f: () => void) {
  try {
    f();
  } catch {}
}
