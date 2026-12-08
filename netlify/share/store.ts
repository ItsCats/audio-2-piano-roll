/**
 * Where share links live: a small key-value interface over Netlify Blobs (store "shares"), with an
 * in-memory version for tests and for running the handlers without Netlify.
 *
 * Keys (all JSON text):
 *   data/<id>                 the share data (src/lib/share/format.ts), served by GET /api/share/<id>
 *   meta/<id>                 ShareMeta: created, hashed IP, size, title, delete-token hash, removed
 *   rate/<kind>/<ipHash>/<day> how many shares or reports that hashed IP sent that day (UTC)
 *   rate/alert/site/<day>     how many alert emails the whole site sent that day (netlify/share/notify.ts)
 *   block/<ipHash>            a blocked sharer (repeat infringer): { at, note }
 *   strike/<ipHash>/<id>      a link of that sharer removed after a copyright notice
 *   report/<time>-<rand>      a report or copyright notice, kept for the owner to review
 */
export interface KV {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** keys starting with `prefix` (at most `limit`) */
  list(prefix: string, limit?: number): Promise<string[]>;
}

export function memoryKV(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async get(key) {
      return data.has(key) ? data.get(key)! : null;
    },
    async set(key, value) {
      data.set(key, value);
    },
    async delete(key) {
      data.delete(key);
    },
    async list(prefix, limit = 1000) {
      return [...data.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit);
    },
  };
}

let blobs: KV | null = null;

/**
 * The Netlify Blobs store (strong consistency: a link works the moment it is made, and a removal
 * shows at once). Loaded on first use, so tests that pass their own store never load the library.
 */
export async function blobsKV(): Promise<KV> {
  if (blobs) return blobs;
  const { getStore } = await import('@netlify/blobs');
  const store = getStore({ name: 'shares', consistency: 'strong' });
  blobs = {
    async get(key) {
      return (await store.get(key, { type: 'text' })) ?? null;
    },
    async set(key, value) {
      await store.set(key, value);
    },
    async delete(key) {
      await store.delete(key);
    },
    async list(prefix, limit = 1000) {
      const out: string[] = [];
      for await (const page of store.list({ prefix, paginate: true })) {
        for (const b of page.blobs) {
          out.push(b.key);
          if (out.length >= limit) return out;
        }
      }
      return out;
    },
  };
  return blobs;
}

export async function getJSON<T>(kv: KV, key: string): Promise<T | null> {
  const s = await kv.get(key);
  if (s === null) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

export const setJSON = (kv: KV, key: string, value: unknown): Promise<void> => kv.set(key, JSON.stringify(value));
