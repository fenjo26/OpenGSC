// One GET against the Rybbit API through safeFetch (redirects re-checked hop by hop, the
// Authorization header dropped on a cross-origin hop). Errors become stable codes the UI translates.

import { safeFetch, SafeFetchError } from "@/lib/security/safeFetch";
import type { RybbitConfig } from "./config";

export type RybbitErrorCode =
  | "not_configured" | "bad_url" | "unsafe_url" | "unauthorized" | "not_found"
  | "rate_limited" | "timeout" | "unreachable" | "bad_request" | "bad_response";

export class RybbitError extends Error {
  constructor(public readonly code: RybbitErrorCode, public readonly status?: number) {
    super(status ? `${code} (${status})` : code);
    this.name = "RybbitError";
  }
}

/** A GET: path from the origin, query parameters, parsed JSON. Throws RybbitError. */
export type RybbitGet = (path: string, query: Record<string, string | number>) => Promise<unknown>;

export function codeFromSafeError(e: unknown): RybbitErrorCode {
  if (e instanceof SafeFetchError) {
    if (e.code === "request_timeout") return "timeout";
    if (e.code === "invalid_url" || e.code === "unsupported_protocol" || e.code === "credentials_not_allowed") return "bad_url";
    if (e.code === "private_address") return "unsafe_url";
    if (e.code === "response_too_large") return "bad_response";
    return "unreachable";
  }
  return "unreachable";
}

/** 401/403 — key missing, wrong or lacking scope (Rybbit also answers 403 for a site you cannot
 *  see); 404 — no such resource; 429 — rate limit (Rybbit Cloud); 400 — a query it refused. */
export function codeFromStatus(status: number): RybbitErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status === 400) return "bad_request";
  return "bad_response";
}

export function buildQuery(query: Record<string, string | number>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) qs.set(k, String(v));
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export function safeRybbitGet(cfg: RybbitConfig): RybbitGet {
  return async (path, query) => {
    let res;
    try {
      res = await safeFetch(`${cfg.url}${path}${buildQuery(query)}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${cfg.key}`, Accept: "application/json" },
        timeoutMs: 15_000,
        maxBytes: 4_000_000,
        // Operator infrastructure, often on the same server: see config.ts.
        allowPrivate: true,
      });
    } catch (e) {
      throw new RybbitError(codeFromSafeError(e));
    }
    if (!res.ok) throw new RybbitError(codeFromStatus(res.status), res.status);
    try {
      return await res.json();
    } catch {
      throw new RybbitError("bad_response", res.status);
    }
  };
}
