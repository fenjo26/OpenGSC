import { NextResponse } from "next/server";
import { workspaceUserId } from "@/lib/team/workspace";
import { isMagicProviderId, type MagicProviderId } from "@/lib/magiclinks/purchases";
import { clientCache, publishedLinksForOrder, type PublishedLink } from "@/lib/magiclinks/publishedLinks";

// POST /api/magiclinks/orders/export  { orders: [{ provider, orderId, createdAt }], from?, to? }
// One CSV with every published link of the given orders — the /magiclinks page sends the orders
// its date filter shows, so the file is exactly that period. Providers are asked per order (no
// bulk endpoint exists); a failing order is listed in the last column instead of failing the file.

export const dynamic = "force-dynamic";

const MAX_ORDERS = 200;
const CONCURRENCY = 4;

function csv(rows: string[][]): string {
  return rows.map(r => r.map(cell => {
    const v = String(cell ?? "");
    return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(",")).join("\r\n");
}

export async function POST(req: Request) {
  const userId = await workspaceUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null) as { orders?: unknown; from?: unknown; to?: unknown } | null;
  const raw = Array.isArray(body?.orders) ? body!.orders : [];
  const orders = raw
    .map(o => o as { provider?: unknown; orderId?: unknown; createdAt?: unknown })
    .filter((o): o is { provider: MagicProviderId; orderId: string; createdAt?: unknown } =>
      isMagicProviderId(o.provider) && typeof o.orderId === "string" && o.orderId.length > 0 && o.orderId.length < 200);
  if (orders.length === 0) return NextResponse.json({ error: "no_orders" }, { status: 400 });
  if (orders.length > MAX_ORDERS) return NextResponse.json({ error: "too_many_orders", max: MAX_ORDERS }, { status: 400 });

  const clients = clientCache(userId);
  const out: { createdAt: string; links: PublishedLink[]; error?: string; provider: string; orderId: string }[] = new Array(orders.length);
  let next = 0;
  const lane = async () => {
    while (next < orders.length) {
      const i = next++;
      const o = orders[i];
      const createdAt = typeof o.createdAt === "string" ? o.createdAt.slice(0, 10) : "";
      try {
        out[i] = { createdAt, links: await publishedLinksForOrder(clients, o.provider, o.orderId), provider: o.provider, orderId: o.orderId };
      } catch (e) {
        out[i] = { createdAt, links: [], error: String((e as Error)?.message ?? e).slice(0, 200), provider: o.provider, orderId: o.orderId };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, orders.length) }, lane));

  const rows: string[][] = [["order_date", "provider", "order_id", "target_url", "anchor", "published_url", "published_at", "error"]];
  for (const o of out) {
    if (o.error) { rows.push([o.createdAt, o.provider, o.orderId, "", "", "", "", o.error]); continue; }
    for (const l of o.links) rows.push([o.createdAt, l.provider, l.orderId, l.targetUrl, l.anchor, l.publishedUrl, l.publishedAt, ""]);
  }

  const span = [body?.from, body?.to].filter(v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v as string)).join("_") || new Date().toISOString().slice(0, 10);
  return new NextResponse(csv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="magiclinks-published-${span}.csv"`,
      "cache-control": "no-store",
    },
  });
}
