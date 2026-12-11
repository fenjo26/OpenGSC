// gscSync Step 7 — generative AI performance (scope=generativeAi), and the creator-profile pass.
//
// Per site and search type: the daily AI total, the same type's overall daily total (the share's
// denominator — over the same type and window, never web overall against Discover AI), and date ×
// page / country / device. The first run for a type backfills from the AI history start; later
// runs rewrite the recent window, because Google revises its freshest days.
//
// webMultimodal and Discover cost extra requests and most sites have none, so they probe the
// daily total first and skip the breakdowns when there is nothing in the window and nothing
// stored.

import type { webmasters_v3 } from "googleapis";
import { prisma } from "@/lib/prisma";
import {
  AI_SEARCH_TYPES, type AiSearchType, type AiDimension, type AiRow,
  aiRequestBody, cleanAiRows, clampAiStart, creatorPlatform, type GscRow,
} from "@/lib/aiPerformance";

const ROW_LIMIT = 25_000;
const MAX_PAGES = 4;
const DIMENSIONS: AiDimension[] = ["page", "country", "device"];

type Wm = webmasters_v3.Webmasters;
type Retry = <T>(label: string, fn: () => Promise<T>) => Promise<T>;

const utcDay = (s: string) => new Date(`${s}T00:00:00.000Z`);

async function fetchRows(wm: Wm, retry: Retry, label: string, siteUrl: string, body: Parameters<typeof aiRequestBody>[0]): Promise<AiRow[]> {
  const out: AiRow[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await retry(label, () => wm.searchanalytics.query({
      siteUrl,
      // `type` and `scope` are newer than googleapis' typings; the API takes them as given.
      requestBody: aiRequestBody({ ...body, rowLimit: ROW_LIMIT, startRow: page * ROW_LIMIT }) as webmasters_v3.Schema$SearchAnalyticsQueryRequest,
    }));
    const raw = (res.data.rows ?? []) as GscRow[];
    out.push(...cleanAiRows(raw));
    if (raw.length < ROW_LIMIT) break;
  }
  return out;
}

export interface AiSyncWindow { recentStartStr: string; endDateStr: string }

/** Returns a short note for the sync log line. Throws nothing: AI must never fail the site. */
export async function syncAiForSite(
  wm: Wm, retry: Retry, siteUrl: string, siteId: string, hostname: string, win: AiSyncWindow,
): Promise<string> {
  const notes: string[] = [];
  for (const type of AI_SEARCH_TYPES) {
    try {
      const stored = await prisma.aiDailyMetric.count({ where: { siteId, searchType: type, dimension: "overall" } });
      // `overall` rows are written for every day Google answers, so "none stored" means this
      // type was never synced — backfill from the start of AI history.
      const startDate = stored === 0 ? clampAiStart("2000-01-01") : clampAiStart(win.recentStartStr);
      const endDate = win.endDateStr;
      if (startDate > endDate) continue;
      const q = (dimension: AiDimension | undefined, scope: "generativeAi" | "overall" = "generativeAi") =>
        fetchRows(wm, retry, hostname, siteUrl, { startDate, endDate, type, dimension, scope });

      const total = await q(undefined);
      if (type !== "web" && total.length === 0 && stored === 0) continue;

      const overall = await q(undefined, "overall");
      const parts: Record<AiDimension, AiRow[]> = { page: [], country: [], device: [] };
      if (total.length > 0) {
        for (const d of DIMENSIONS) parts[d] = await q(d);
      }

      const rows = [
        ...total.map(r => ({ ...r, dimension: "total", key: "" })),
        ...overall.map(r => ({ ...r, dimension: "overall", key: "" })),
        ...DIMENSIONS.flatMap(d => parts[d].map(r => ({ ...r, dimension: d as string }))),
      ];
      await prisma.$transaction([
        prisma.aiDailyMetric.deleteMany({ where: { siteId, searchType: type, date: { gte: utcDay(startDate), lte: utcDay(endDate) } } }),
        prisma.aiDailyMetric.createMany({
          data: rows.map(r => ({
            siteId, searchType: type, dimension: r.dimension, key: r.key,
            date: utcDay(r.date), clicks: r.clicks, impressions: r.impressions,
          })),
        }),
      ]);
      const clicks = total.reduce((s, r) => s + r.clicks, 0);
      notes.push(`ai-${type}:${total.length}d/${clicks}c${stored === 0 ? "(full)" : ""}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[GSC Sync]     ${hostname}: AI ${type} skipped — ${msg.slice(0, 200)}`);
    }
  }
  return notes.join(" ");
}

/**
 * Creator profiles of one user: upsert the profile row, then the AI daily totals per type.
 * Profiles Google stops listing are left alone — their history is still true.
 */
export async function syncCreatorProfiles(
  wm: Wm, retry: Retry, userId: string, siteUrls: string[], win: AiSyncWindow,
): Promise<void> {
  for (const siteUrl of siteUrls) {
    try {
      const profile = await prisma.creatorProfile.upsert({
        where: { userId_siteUrl: { userId, siteUrl } },
        update: { lastSeenAt: new Date() },
        create: { userId, siteUrl, platform: creatorPlatform(siteUrl) },
      });
      for (const type of AI_SEARCH_TYPES) {
        const stored = await prisma.creatorAiDaily.count({ where: { profileId: profile.id, searchType: type } });
        const startDate = stored === 0 ? clampAiStart("2000-01-01") : clampAiStart(win.recentStartStr);
        if (startDate > win.endDateStr) continue;
        let rows: AiRow[];
        try {
          rows = await fetchRows(wm, retry, siteUrl, siteUrl, { startDate, endDate: win.endDateStr, type: type as AiSearchType });
        } catch {
          continue; // a type the profile does not support is a 400 — not an error worth logging
        }
        if (rows.length === 0 && stored === 0) continue;
        await prisma.$transaction([
          prisma.creatorAiDaily.deleteMany({ where: { profileId: profile.id, searchType: type, date: { gte: utcDay(startDate), lte: utcDay(win.endDateStr) } } }),
          prisma.creatorAiDaily.createMany({
            data: rows.map(r => ({ profileId: profile.id, searchType: type, date: utcDay(r.date), clicks: r.clicks, impressions: r.impressions })),
          }),
        ]);
      }
    } catch (err) {
      console.warn(`[GSC Sync]   creator profile ${siteUrl} skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
