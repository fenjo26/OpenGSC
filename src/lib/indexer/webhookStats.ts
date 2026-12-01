// Counts and log cleanup for the doorway webhook.
// Pages and subdomains used to grow by a coin flip, and the cleanup deleted every
// domain's rows, not just the one that sent the hit.

export const LOGS_KEPT_PER_DOMAIN = 5000;

export function domainLogRetentionSql(): string {
  return `DELETE FROM "IndexerLog" WHERE "domainId" = ? AND "id" NOT IN (SELECT "id" FROM "IndexerLog" WHERE "domainId" = ? ORDER BY "timestamp" DESC LIMIT ${LOGS_KEPT_PER_DOMAIN})`;
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

function apexOf(domainName: string): string {
  return domainName
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .split(":")[0];
}

/** How much to add after this hit. A repeat of the same address adds nothing. */
export function countDeltas(input: {
  url: string;
  domainName: string;
  urlSeen: boolean;
  hostSeen: boolean;
}): { pages: number; subdomains: number } {
  const host = hostOf(input.url);
  const apex = apexOf(input.domainName);
  const isSubdomain = !!host && !!apex && host !== apex && host.endsWith(`.${apex}`);
  return {
    pages: input.urlSeen ? 0 : 1,
    subdomains: isSubdomain && !input.hostSeen ? 1 : 0,
  };
}
