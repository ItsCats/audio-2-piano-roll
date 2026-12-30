/**
 * Where share links live: a small key-value interface over Netlify Blobs (store "shares"; deploy
 * previews use "shares-preview"), with an
 * in-memory version for tests and for running the handlers without Netlify.
 *
 * Keys (all JSON text):
 *   data/<id>                 the share data (src/lib/share/format.ts), served by GET /api/share/<id>
 *   meta/<id>                 ShareMeta: created, hashed IP, size, title, delete-token hash, removed
 *   rate/<kind>/<ipHash>/<day>/<rand>  one share or report attempt of that hashed IP that day (UTC)
 *   removed/<id>              { at } of a link the admin removed (the daily cleanup's list)
 *   rate/alert/site/<day>     how many alert emails the whole site sent that day (netlify/share/notify.ts)
 *   block/<ipHash>            a blocked sharer (repeat infringer): { at, note }
 *   strike/<ipHash>/<id>      a link of that sharer removed after a copyright notice
 *   use/…                     anonymous import and export counts (netlify/share/counts.ts)
 *   msg/<kind>/<time>-<rand>  a review or a manga recommendation (netlify/share/messages.ts)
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

const kvs = new Map<string, KV>();

/** The live site's store, and the one deploy previews and branch deploys use (they must not touch live links). */
export const SHARE_STORES = ['shares', 'shares-preview'] as const;
export type ShareStore = (typeof SHARE_STORES)[number];

/**
 * The store for a request: deploy previews and branch deploys (hosts like
 * deploy-preview-46--site.netlify.app, which Netlify gives no other run-time sign of) get their own.
 */
export function shareStoreFor(reqUrl: string): ShareStore {
  try {
    const host = new URL(reqUrl).hostname;
    return host.endsWith('.netlify.app') && host.includes('--') ? 'shares-preview' : 'shares';
  } catch {
    return 'shares';
  }
}

/**
 * A Netlify Blobs store (strong consistency: a link works the moment it is made, and a removal
 * shows at once). Loaded on first use, so tests that pass their own store never load the library.
 */
export async function blobsKV(name: ShareStore = 'shares'): Promise<KV> {
  const hit = kvs.get(name);
  if (hit) return hit;
  const { getStore } = await import('@netlify/blobs');
  const store = getStore({ name, consistency: 'strong' });
  const blobs: KV = {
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
  kvs.set(name, blobs);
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
