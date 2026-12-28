// A cookie store the tests control; stands in for next/headers `cookies()`.
type Entry = { name: string; value: string };
const store = new Map<string, string>();

export const jar = {
  get(name: string): Entry | undefined {
    const value = store.get(name);
    return value === undefined ? undefined : { name, value };
  },
  getAll(): Entry[] { return [...store].map(([name, value]) => ({ name, value })); },
  has(name: string) { return store.has(name); },
  set(a: string | { name: string; value: string; maxAge?: number }, b?: string, c?: { maxAge?: number }) {
    const name = typeof a === "string" ? a : a.name;
    const value = typeof a === "string" ? (b ?? "") : a.value;
    const maxAge = typeof a === "string" ? c?.maxAge : a.maxAge;
    if (maxAge === 0 || value === "") store.delete(name);
    else store.set(name, value);
  },
  delete(name: string) { store.delete(name); },
  clear() { store.clear(); },
};
