import type { HooksSystem } from "./HooksSystem.js";
import type { RouteParams, SearchParams } from "./ComponentRuntime.js";

// Scope subscriptions to components using each hook. An unchanged snapshot
// is the same object, so the state setter can skip unrelated navigations.
function signal<T>(read: () => T) {
  const readers = new Set<(value: T) => void>();
  function use(hooks: HooksSystem): T {
    const [value, set] = hooks.useState<T>(read);
    hooks.useLayoutEffect(() => {
      readers.add(set);
      return () => { readers.delete(set); };
    }, []);
    return value;
  }
  function publish() {
    if (!readers.size) return;
    const value = read();
    for (const update of readers) update(value);
  }
  return { use, publish };
}

// Freezing URLSearchParams itself leaves its internal list mutable. Keep
// the native object private, including the third argument of forEach.
function queryView(search: string): SearchParams {
  const source = new URLSearchParams(search);
  const view: SearchParams = {
    size: source.size,
    get: source.get.bind(source),
    getAll: source.getAll.bind(source),
    has: source.has.bind(source),
    keys: source.keys.bind(source),
    values: source.values.bind(source),
    entries: source.entries.bind(source),
    [Symbol.iterator]: source.entries.bind(source),
    toString: source.toString.bind(source),
    forEach(callback, thisArg) {
      source.forEach((value, key) => callback.call(thisArg, value, key, view));
    },
  };
  return Object.freeze(view);
}

let lastQuery: { search: string; view: SearchParams } | undefined;
function readSearch(): SearchParams {
  const search = window.location.search;
  if (lastQuery?.search !== search) lastQuery = { search, view: queryView(search) };
  return lastQuery.view;
}

const empty: RouteParams = Object.freeze(Object.create(null));
let params = empty;

// The router supplies decoded values. Never infer names from a URL or
// decode an already decoded segment. Copy catch-alls before freezing.
export function installParams(raw: unknown): void {
  if (raw === undefined) {
    params = empty;
    return;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError("Route params must be an object of strings or string arrays.");
  }
  const next: Record<string, string | readonly string[]> = Object.create(null);
  let changed = false;
  for (const [name, value] of Object.entries(raw)) {
    const prior = params[name];
    if (typeof value === "string") {
      next[name] = value;
    } else if (Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === "string")) {
      next[name] = Array.isArray(prior) && prior.length === value.length && value.every((v, i) => v === prior[i])
        ? prior : Object.freeze([...value]);
    } else {
      throw new TypeError(`Route param "${name}" must be a string or nonempty string array.`);
    }
    if (next[name] !== prior) changed = true;
  }
  const count = Object.keys(next).length;
  if (!count) params = empty;
  else if (changed || count !== Object.keys(params).length) params = Object.freeze(next);
}

const path = signal(() => window.location.pathname);
const search = signal(readSearch);
const route = signal(() => params);
export const usePathname = path.use;
export const useSearchParams = search.use;
export const useParams = route.use;

export function publishRoute(): void {
  path.publish();
  search.publish();
  route.publish();
}
