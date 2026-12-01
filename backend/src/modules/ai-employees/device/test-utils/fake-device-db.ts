/**
 * Spec helper (not a spec): a drizzle-like chain where every awaited query takes the next queued
 * result. `calls` records each chained call (select, from, where, update, set, insert, values …).
 */
export function fakeDb(queue: unknown[] = []) {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const make = (): unknown =>
    new Proxy(function () {}, {
      get(_t, prop: string | symbol) {
        if (prop === 'then') {
          const v = queue.length ? queue.shift() : [];
          return (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) =>
            (v instanceof Error ? Promise.reject(v) : Promise.resolve(v)).then(res, rej);
        }
        return (...args: unknown[]) => {
          calls.push({ op: String(prop), args });
          return make();
        };
      },
    });
  return { database: { db: make() } as never, calls, queue };
}

/** In-memory Redis with the calls the device services use. */
export function fakeRedis() {
  const store = new Map<string, string>();
  const published: Array<[string, string]> = [];
  const client = {
    publish: async (ch: string, msg: string) => {
      published.push([ch, msg]);
      return 1;
    },
    getdel: async (k: string) => {
      const v = store.get(k) ?? null;
      store.delete(k);
      return v;
    },
  };
  return {
    store,
    published,
    redis: {
      getClient: () => client,
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => {
        store.set(k, v);
        return 'OK';
      },
      setIfNotExists: async (k: string, v: string) => {
        if (store.has(k)) return false;
        store.set(k, v);
        return true;
      },
      del: async (k: string) => (store.delete(k) ? 1 : 0),
    } as never,
  };
}
