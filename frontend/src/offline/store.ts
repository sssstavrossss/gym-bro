/**
 * Where the phone keeps the server's last answers, so the app can open and show them offline.
 * IndexedDB in a browser; a Map when IndexedDB is missing (tests, some private windows). A
 * native build can swap in its own store behind the same calls.
 */
export interface Saved<T> {
  /** When the server sent it, in ms. */
  at: number;
  body: T;
}

export interface OfflineStore {
  get<T>(key: string): Promise<Saved<T> | null>;
  put(key: string, value: Saved<unknown>): Promise<void>;
  /** Reads and writes the key in one transaction, so changes from two tabs both hold. Null from `change` writes nothing. */
  update<T>(key: string, change: (old: Saved<T> | null) => Saved<T> | null): Promise<Saved<T> | null>;
  /** Removes every key that starts with `prefix`. */
  clear(prefix: string): Promise<void>;
}

const DB_NAME = "gymbro-offline";
const STORE = "responses";

function memoryStore(): OfflineStore {
  const map = new Map<string, Saved<unknown>>();
  return {
    async get<T>(key: string) {
      return (map.get(key) as Saved<T> | undefined) ?? null;
    },
    async put(key, value) {
      map.set(key, value);
    },
    async update<T>(key: string, change: (old: Saved<T> | null) => Saved<T> | null) {
      const next = change((map.get(key) as Saved<T> | undefined) ?? null);
      if (next) map.set(key, next);
      return (map.get(key) as Saved<T> | undefined) ?? null;
    },
    async clear(prefix) {
      for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
    },
  };
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function indexedStore(factory: IDBFactory): OfflineStore {
  let opening: Promise<IDBDatabase> | null = null;
  const db = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error: unknown) => {
      opening = null;
      throw error;
    });
    return opening;
  };
  const store = async (mode: IDBTransactionMode) => (await db()).transaction(STORE, mode).objectStore(STORE);
  return {
    async get<T>(key: string) {
      return ((await done((await store("readonly")).get(key))) as Saved<T> | undefined) ?? null;
    },
    async put(key, value) {
      await done((await store("readwrite")).put(value, key));
    },
    async update<T>(key: string, change: (old: Saved<T> | null) => Saved<T> | null) {
      const target = await store("readwrite");
      return new Promise<Saved<T> | null>((resolve, reject) => {
        let after: Saved<T> | null = null;
        const read = target.get(key);
        // The put goes in from the read's own callback, so nothing runs between the two.
        read.onsuccess = () => {
          const old = (read.result as Saved<T> | undefined) ?? null;
          const next = change(old);
          after = next ?? old;
          if (next) target.put(next, key);
        };
        target.transaction.oncomplete = () => resolve(after);
        target.transaction.onabort = () => reject(target.transaction.error);
      });
    },
    async clear(prefix) {
      await done((await store("readwrite")).delete(IDBKeyRange.bound(prefix, `${prefix}￿`)));
    },
  };
}

/** Never throws: a store that fails behaves like an empty one, and the app falls back to the network. */
function quiet(inner: OfflineStore): OfflineStore {
  return {
    async get<T>(key: string) {
      try { return await inner.get<T>(key); } catch { return null; }
    },
    async put(key, value) {
      try { await inner.put(key, value); } catch { /* full or blocked: the next answer tries again */ }
    },
    async update<T>(key: string, change: (old: Saved<T> | null) => Saved<T> | null) {
      try { return await inner.update(key, change); } catch { return null; }
    },
    async clear(prefix) {
      try { await inner.clear(prefix); } catch { /* nothing to clear */ }
    },
  };
}

export const offlineStore: OfflineStore = quiet(
  typeof indexedDB === "undefined" ? memoryStore() : indexedStore(indexedDB),
);
