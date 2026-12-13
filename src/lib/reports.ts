import { sourceChecksIncomplete } from "@/lib/source-health";
import { readerContext } from "@/lib/reader-store";
import { revalidatePath } from "next/cache";
import { priorCoverage } from "@/lib/briefing";
import { and, asc, desc, eq, gt, gte, lt } from "drizzle-orm";
import { getDb } from "@/db/client";
import { dailyReports, ingestionRuns, reportVideos, videos } from "@/db/schema";
import { generateDailyReportMarkdown } from "@/lib/ai";
import { logError } from "@/lib/errors";
import { buildFeedbackProfile } from "@/lib/feedback";
import { summarizeUnsummarizedRecentVideos, videosForReport } from "@/lib/ingestion";
import { createReportSlug, todayIso } from "@/lib/slug";
import { fetchTopNews } from "@/lib/top-news";

export async function generateDailyReport(reportDate = todayIso()) {
  const db = getDb();
  // Runs alongside channel summarization and briefing generation to stay within the function time limit.
  const topNewsPromise = fetchTopNews(reportDate);
  await summarizeUnsummarizedRecentVideos(false, 4);
  const reportInput = await videosForReport(72, reportDate);
  const since = new Date(`${reportDate}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - 14);
  const previous = await db.select().from(dailyReports).where(and(lt(dailyReports.date, reportDate), gte(dailyReports.date, since.toISOString().slice(0, 10)))).orderBy(desc(dailyReports.date));
  const [feedbackProfile, reader, [lastRun]] = await Promise.all([buildFeedbackProfile(), readerContext(), db.select().from(ingestionRuns).orderBy(desc(ingestionRuns.startedAt)).limit(1)]);

  try {
    const generated = await generateDailyReportMarkdown(reportDate, reportInput, feedbackProfile, priorCoverage(previous), sourceChecksIncomplete(lastRun), reader);
    const structuredJson = { ...generated.structuredJson, topNews: await topNewsPromise };
    const slug = createReportSlug(reportDate);
    const sourceVideoIds = reportInput.map((row) => row.video.id);

    const [report] = await db
      .insert(dailyReports)
      .values({
        date: reportDate,
        title: generated.title,
        slug,
        summaryPreview: generated.summaryPreview,
        fullMarkdown: generated.fullMarkdown,
        structuredJson,
        sourceVideoIds,
        tags: generated.tags,
      })
      .onConflictDoUpdate({
        target: dailyReports.slug,
        set: {
          title: generated.title,
          summaryPreview: generated.summaryPreview,
          fullMarkdown: generated.fullMarkdown,
          structuredJson,
          sourceVideoIds,
          tags: generated.tags,
          generatedAt: new Date(),
          updatedAt: new Date(),
        },
      })
      .returning();

    await db.delete(reportVideos).where(eq(reportVideos.reportId, report.id));
    if (sourceVideoIds.length > 0) {
      await db.insert(reportVideos).values(
        sourceVideoIds.map((videoId) => ({
          reportId: report.id,
          videoId,
        })),
      );
    }

    revalidatePath("/");
    revalidatePath(`/daily-pulse/${slug}`);
    revalidatePath("/archive");
    return report;
  } catch (error) {
    await logError("OpenAI generation", error, { reportDate, videoCount: reportInput.length });
    throw error;
  }
}

// Sorted by calendar date (matching adjacentReports' definition of "latest"),
// not generatedAt — otherwise regenerating an older day's report after a newer
// one already exists would make the home page redirect land on the older day.
export async function latestReport() {
  const [report] = await getDb()
    .select()
    .from(dailyReports)
    .orderBy(desc(dailyReports.date), desc(dailyReports.generatedAt))
    .limit(1);
  return report ?? null;
}

// Previous/next/latest reports by calendar date (not generatedAt), for in-report
// navigation between consecutive days.
export async function adjacentReports(date: string) {
  const db = getDb();
  const cols = { id: dailyReports.id, slug: dailyReports.slug, date: dailyReports.date };

  const [previous, next, latest] = await Promise.all([
    db.select(cols).from(dailyReports).where(lt(dailyReports.date, date)).orderBy(desc(dailyReports.date)).limit(1),
    db.select(cols).from(dailyReports).where(gt(dailyReports.date, date)).orderBy(asc(dailyReports.date)).limit(1),
    db.select(cols).from(dailyReports).orderBy(desc(dailyReports.date)).limit(1),
  ]);

  return { previous: previous[0] ?? null, next: next[0] ?? null, latest: latest[0] ?? null };
}

export async function reportSources(reportId: string) {
  const rows = await getDb()
    .select()
    .from(reportVideos)
    .innerJoin(videos, eq(reportVideos.videoId, videos.id))
    .where(eq(reportVideos.reportId, reportId));
  return rows.map((row) => row.videos);
}
