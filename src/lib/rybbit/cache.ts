// Process memory cache for Rybbit answers. Concurrent calls with one key share one request, so ten
// open tabs do not hit Rybbit ten times; a failure is kept briefly so a broken instance is not
// hammered either. Keys include the instance URL: switching instances never serves the old data.

import type { RybbitConfig } from "./config";

const MAX_ENTRIES = 5000;
const ERROR_TTL_MS = 15_000;

type Entry = { at: number; ttl: number; value?: unknown; error?: unknown; pending?: Promise<unknown> };
const store = new Map<string, Entry>();

export async function rybbitCached<T>(cfg: RybbitConfig, key: string, load: () => Promise<T>, ttlMs = 5 * 60_000, now = Date.now): Promise<T> {
  const k = `${cfg.url}|${key}`;
  const e = store.get(k);
  const t = now();
  if (e?.pending) return e.pending as Promise<T>;
  if (e && t - e.at < e.ttl) {
    if ("error" in e && e.error !== undefined) throw e.error;
    return e.value as T;
  }
  const pending = load().then(
    value => { store.set(k, { at: now(), ttl: ttlMs, value }); return value; },
    error => { store.set(k, { at: now(), ttl: ERROR_TTL_MS, error }); throw error; },
  );
  store.set(k, { at: t, ttl: 0, pending });
  if (store.size > MAX_ENTRIES) {
    const cut = Math.floor(MAX_ENTRIES / 4);
    let i = 0;
    for (const key2 of store.keys()) { if (i++ >= cut) break; if (!store.get(key2)?.pending) store.delete(key2); }
  }
  return pending;
}

export function clearRybbitCache(): void {
  store.clear();
}
