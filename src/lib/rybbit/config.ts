// Connection to the operator's own Rybbit instance (self-hosted web analytics, rybbit.io). The URL
// and API key live in InstanceSetting — a workspace reads one analytics instance — like Orbitra.
//
// Rybbit is operator-configured infrastructure, often on the same server as OpenGSC, so its address
// may be private (like A-Parser and Orbitra). The key is a secret: GET answers only with a preview.

import { prisma } from "@/lib/prisma";

export const RYBBIT_URL_KEY = "rybbit_url";
export const RYBBIT_KEY_KEY = "rybbit_key";

export interface RybbitConfig { url: string; key: string }

export class RybbitConfigError extends Error {
  constructor(public readonly code: "bad_url" | "bad_key") { super(code); }
}

/** The instance origin (https://analytics.example.com, no trailing slash); null when unusable.
 *  A path is refused rather than guessed: the API lives at the origin. */
export function normalizeRybbitUrl(raw: string): string | null {
  let s = (raw || "").trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password || u.search || u.hash) return null;
  if (u.pathname !== "/" && u.pathname !== "") return null;
  return u.origin;
}

export async function readRybbitConfig(): Promise<RybbitConfig | null> {
  const rows = await prisma.instanceSetting.findMany({ where: { key: { in: [RYBBIT_URL_KEY, RYBBIT_KEY_KEY] } } });
  const url = rows.find(r => r.key === RYBBIT_URL_KEY)?.value.trim();
  const key = rows.find(r => r.key === RYBBIT_KEY_KEY)?.value.trim();
  return url && key ? { url, key } : null;
}

/** An empty key keeps the stored one (only the address changed). */
export async function saveRybbitConfig(rawUrl: string, rawKey: string): Promise<RybbitConfig> {
  const url = normalizeRybbitUrl(rawUrl);
  if (!url) throw new RybbitConfigError("bad_url");
  let key = (rawKey || "").trim();
  if (!key) key = (await readRybbitConfig())?.key ?? "";
  if (!key) throw new RybbitConfigError("bad_key");
  for (const [k, value] of [[RYBBIT_URL_KEY, url], [RYBBIT_KEY_KEY, key]] as const) {
    await prisma.instanceSetting.upsert({ where: { key: k }, create: { key: k, value }, update: { value } });
  }
  return { url, key };
}

export async function clearRybbitConfig(): Promise<void> {
  await prisma.instanceSetting.deleteMany({ where: { key: { in: [RYBBIT_URL_KEY, RYBBIT_KEY_KEY] } } });
}
