// The published placements of one paid order, in one shape for every provider — what the
// period export (/api/magiclinks/orders/export) writes. The per-order CSV route keeps its own
// provider-specific columns; this is the common denominator.

import { fieldLinkClientFor, magic369ClientFor } from "@/lib/magiclinks/providers";
import { PROVIDER_FIELDLINK, PROVIDER_MAGIC369_LINKS, providerName, type MagicProviderId } from "@/lib/magiclinks/purchases";

export interface PublishedLink {
  provider: string;
  orderId: string;
  targetUrl: string;
  anchor: string;
  publishedUrl: string;
  publishedAt: string;
}

type Clients = {
  fieldlink: Awaited<ReturnType<typeof fieldLinkClientFor>> | undefined;
  magic369: Awaited<ReturnType<typeof magic369ClientFor>> | undefined;
};

/** Client lookups are cached per export: one settings read per provider, not per order. */
export function clientCache(userId: string) {
  const c: Clients = { fieldlink: undefined, magic369: undefined };
  return {
    fieldlink: async () => (c.fieldlink === undefined ? (c.fieldlink = await fieldLinkClientFor(userId)) : c.fieldlink),
    magic369: async () => (c.magic369 === undefined ? (c.magic369 = await magic369ClientFor(userId)) : c.magic369),
  };
}

export async function publishedLinksForOrder(
  clients: ReturnType<typeof clientCache>, provider: MagicProviderId, orderId: string,
): Promise<PublishedLink[]> {
  const name = providerName(provider);
  if (provider === PROVIDER_FIELDLINK) {
    const client = await clients.fieldlink();
    if (!client) return [];
    const { rows } = await client.order(orderId);
    return rows
      .filter(r => r.result?.destination)
      .map(r => ({ provider: name, orderId, targetUrl: r.input?.targetUrl ?? "", anchor: r.input?.anchor ?? "", publishedUrl: r.result?.destination ?? "", publishedAt: "" }));
  }
  const client = await clients.magic369();
  if (!client) return [];
  if (provider === PROVIDER_MAGIC369_LINKS) {
    const links = await client.linkOrderLinks(orderId);
    return links.map(l => ({ provider: name, orderId, targetUrl: l.url, anchor: l.anchor, publishedUrl: l.pageUrl || l.website, publishedAt: l.publishedAt ?? "" }));
  }
  const articles = await client.orderArticles(orderId);
  return articles
    .filter(a => a.publishedUrl)
    .map(a => ({ provider: name, orderId, targetUrl: a.url, anchor: a.anchor, publishedUrl: a.publishedUrl, publishedAt: a.publishedAt ?? "" }));
}
