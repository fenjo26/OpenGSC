import { NextResponse } from 'next/server';
import { workspaceUserId } from "@/lib/team/workspace";
import { prisma } from '@/lib/prisma';
import { resolveWindow, previousWindow } from '@/lib/periodWindow';
import { aiReport, aiSiteTotals, creatorTotals, parseAiType } from '@/lib/aiPerformance';

// GET /api/gsc/ai-traffic?siteId=<Site.id|all>&period=&start=&end=&comparison=&matchWd=&type=
// Generative AI performance (AI Overviews / AI Mode) from the locally synced AiDailyMetric rows —
// no Google call here. `siteId=all` adds the per-site table and the creator profiles.
export async function GET(req: Request) {
  const userId = await workspaceUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const sp = new URL(req.url).searchParams;
  const siteParam = sp.get('siteId') || 'all';
  const type = parseAiType(sp.get('type'));
  const window = resolveWindow(sp.get('period') || '28d', sp.get('start'), sp.get('end'));
  const prev = previousWindow(window, sp.get('comparison') || 'previous', sp.get('matchWd') === 'true');

  const sites = await prisma.site.findMany({
    where: { userId, archivedAt: null, ...(siteParam === 'all' ? {} : { id: siteParam }) },
    select: { id: true, url: true, siteId: true },
  });
  if (siteParam !== 'all' && sites.length === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ids = sites.map(s => s.id);

  const report = await aiReport(ids, type, window, prev, { pages: siteParam === 'all' ? 300 : 200 });
  const urlById = new Map(sites.map(s => [s.id, s.url]));
  const pages = report.pages.map(p => ({ ...p, site: urlById.get(p.siteId) ?? '' }));

  if (siteParam !== 'all') return NextResponse.json({ ...report, pages });

  const [perSite, creators] = await Promise.all([
    aiSiteTotals(ids, type, window, prev),
    creatorTotals(userId, type, window, prev),
  ]);
  const siteRows = [...perSite.values()]
    .map(r => ({ ...r, url: urlById.get(r.siteId) ?? '' }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  return NextResponse.json({ ...report, pages, sites: siteRows, creators });
}
