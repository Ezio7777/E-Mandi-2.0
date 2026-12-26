import "@testing-library/jest-dom/vitest";

// Node >= 25 exposes its own global localStorage (empty without --localstorage-file) that shadows jsdom's, so
// `localStorage.clear is not a function`. Install an in-memory Storage when the real one is unusable.
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null,
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => void m.delete(k),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
  };
}
for (const name of ["localStorage", "sessionStorage"] as const) {
  if (typeof (globalThis as { window?: Window }).window !== "undefined" && typeof window[name]?.clear !== "function") {
    Object.defineProperty(window, name, { value: memoryStorage(), configurable: true, writable: true });
  }
}

process.env.NEXT_PUBLIC_API_URL = "http://localhost:8000";
