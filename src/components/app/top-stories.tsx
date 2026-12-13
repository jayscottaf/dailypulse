import { safeSourceUrl } from "@/lib/stories";
import { formatReportDate } from "@/lib/slug";
import { TOP_NEWS_TOPICS, topNewsTopicKeys, type TopNewsStory, type TopNewsTopic } from "@/lib/top-news";
import { cn } from "@/lib/utils";

const TOPIC_COLOR: Record<TopNewsTopic, { text: string; dot: string; tint: string }> = {
  finance: { text: "text-emerald-500", dot: "bg-emerald-500", tint: "bg-emerald-500/10" },
  ai: { text: "text-violet-400", dot: "bg-violet-400", tint: "bg-violet-400/10" },
  tesla: { text: "text-red-500", dot: "bg-red-500", tint: "bg-red-500/10" },
};

export function TopStories({ topics, feedDate, stale }: { topics: Record<TopNewsTopic, TopNewsStory[]>; feedDate?: string; stale: boolean }) {
  const present = topNewsTopicKeys.filter(topic => topics[topic].length);
  if (!present.length) return null;
  return (
    <section aria-labelledby="top-stories-heading" className="max-w-3xl">
      <h2 id="top-stories-heading" className="text-2xl font-semibold tracking-tight">Top stories on X</h2>
      <p className="mt-1 text-sm text-muted-foreground">The most-discussed finance, AI and Tesla news, each linked to free coverage.</p>
      {stale && feedDate ? (
        <p role="status" className="mt-3 inline-block rounded-md bg-amber-500/10 px-3 py-1.5 text-xs text-amber-500">
          Not updated yet. Showing the most recent stories, from {formatReportDate(feedDate)}.
        </p>
      ) : null}
      <div className="mt-6 space-y-9">
        {present.map(topic => (
          <div key={topic}>
            <h3 className={cn("flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em]", TOPIC_COLOR[topic].text)}>
              <span className={cn("size-2 rounded-full", TOPIC_COLOR[topic].dot)} aria-hidden="true" />
              {TOP_NEWS_TOPICS[topic].label}
            </h3>
            <ol className="mt-4 space-y-6">
              {topics[topic].map((story, index) => {
                const lead = safeSourceUrl(story.sources[0]?.url ?? "");
                return (
                  <li key={`${topic}-${index}`} className="flex gap-4">
                    <span className={cn("pt-0.5 font-mono text-sm", TOPIC_COLOR[topic].text)} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                    <div className="min-w-0">
                      <h4 className="font-semibold leading-6">
                        {lead ? <a href={lead} target="_blank" rel="noreferrer" className="hover:underline">{story.headline}</a> : story.headline}
                      </h4>
                      {story.buzz ? <p className={cn("mt-0.5 text-xs font-medium", TOPIC_COLOR[topic].text)}>{story.buzz}</p> : null}
                      <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{story.summary}</p>
                      {story.whyItMatters ? (
                        <p className={cn("mt-2 rounded-md px-3 py-2 text-sm leading-6", TOPIC_COLOR[topic].tint)}>
                          <span className={cn("font-semibold", TOPIC_COLOR[topic].text)}>Why it matters: </span>{story.whyItMatters}
                        </p>
                      ) : null}
                      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        {story.sources.flatMap(source => {
                          const url = safeSourceUrl(source.url);
                          return url ? [<a key={url} href={url} target="_blank" rel="noreferrer" className="underline hover:text-foreground">{source.name}</a>] : [];
                        })}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
    </section>
  );
}
