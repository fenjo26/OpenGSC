import { NextResponse } from "next/server";
import { requireWorkspace } from "@/lib/team/workspace";
import { readRybbitConfig, saveRybbitConfig, clearRybbitConfig, normalizeRybbitUrl, RybbitConfigError, type RybbitConfig } from "@/lib/rybbit/config";
import { createRybbitClient } from "@/lib/rybbit/client";
import { RybbitError } from "@/lib/rybbit/transport";
import { clearRybbitCache } from "@/lib/rybbit/cache";
import { maskSecret } from "@/lib/publish/store";

// Rybbit connection (Settings → Integrations).
//   GET     { configured, url, keyPreview } — any workspace member
//   PUT     { url, key } save (empty key keeps the stored one)        — manageSecrets
//   DELETE  disconnect                                                 — manageSecrets
//   POST    { url?, key? } test without saving; no fields = the saved  — manageSecrets
// manageSecrets because the key reads the whole Rybbit organisation and the URL makes this server
// call out — the same guard as linking GA4.

const view = (cfg: RybbitConfig | null) => ({ configured: !!cfg, url: cfg?.url ?? null, keyPreview: cfg ? maskSecret(cfg.key) : null });

export async function GET() {
  const g = await requireWorkspace("read");
  if (!g.ok) return g.response;
  return NextResponse.json(view(await readRybbitConfig()));
}

export async function PUT(req: Request) {
  const g = await requireWorkspace("manageSecrets");
  if (!g.ok) return g.response;
  const b = await req.json().catch(() => ({} as Record<string, unknown>));
  try {
    const cfg = await saveRybbitConfig(String(b.url ?? ""), String(b.key ?? ""));
    clearRybbitCache();
    return NextResponse.json(view(cfg));
  } catch (e) {
    if (e instanceof RybbitConfigError) return NextResponse.json({ error: e.code }, { status: 400 });
    throw e;
  }
}

export async function DELETE() {
  const g = await requireWorkspace("manageSecrets");
  if (!g.ok) return g.response;
  await clearRybbitConfig();
  clearRybbitCache();
  return NextResponse.json({ configured: false });
}

export async function POST(req: Request) {
  const g = await requireWorkspace("manageSecrets");
  if (!g.ok) return g.response;
  const b = await req.json().catch(() => ({} as Record<string, unknown>));
  const saved = await readRybbitConfig();
  const rawUrl = String(b.url ?? "").trim();
  const url = rawUrl ? normalizeRybbitUrl(rawUrl) : saved?.url ?? null;
  const key = String(b.key ?? "").trim() || saved?.key || "";
  if (!url) return NextResponse.json({ ok: false, error: rawUrl ? "bad_url" : "not_configured" });
  if (!key) return NextResponse.json({ ok: false, error: "bad_key" });
  try {
    const sites = await createRybbitClient({ url, key }).listSites();
    return NextResponse.json({ ok: true, organizations: new Set(sites.map(s => s.organizationId)).size, sites: sites.length });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof RybbitError ? e.code : "unreachable" });
  }
}
