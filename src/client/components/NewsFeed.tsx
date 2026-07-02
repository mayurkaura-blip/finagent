import type { NewsResult } from "../lib/api";
import { sentimentColor, timeAgo } from "../lib/format";

// Recent-news panel with per-headline sentiment chips + a net-sentiment summary.
// Shown in the right rail under the analysis card when a symbol is selected.
export default function NewsFeed({
  news,
  loading,
  symbol,
}: {
  news: NewsResult | null;
  loading: boolean;
  symbol: string | null;
}) {
  if (!symbol) return null;

  return (
    <div className="card p-4 fade-up">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          📰 News &amp; sentiment
        </h3>
        {news && news.articles.length > 0 && (
          <span
            className="chip"
            style={{
              background: `${sentimentColor[news.netSentiment]}1a`,
              color: sentimentColor[news.netSentiment],
            }}
            title={`${news.positive} positive · ${news.negative} negative · ${news.riskFlags} risk-flagged`}
          >
            {news.netSentiment}
            {news.riskFlags > 0 && <span className="ml-1">⚠ {news.riskFlags}</span>}
          </span>
        )}
      </div>

      {loading && (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-10 bg-white/5 rounded-lg animate-pulse" />
          ))}
        </div>
      )}

      {!loading && (!news || news.articles.length === 0) && (
        <p className="text-xs text-slate-500">No recent headlines found for {symbol}.</p>
      )}

      {!loading && news && news.articles.length > 0 && (
        <ul className="space-y-2">
          {news.articles.map((a, i) => (
            <li key={i}>
              <a
                href={a.link}
                target="_blank"
                rel="noopener noreferrer"
                className="block rounded-lg p-2 -mx-1 hover:bg-white/5 transition group"
              >
                <div className="flex items-start gap-2">
                  <span
                    className="mt-1 w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ background: sentimentColor[a.sentiment] }}
                    title={a.sentiment}
                  />
                  <div className="min-w-0">
                    <p className="text-xs leading-snug text-slate-200 group-hover:text-white line-clamp-2">
                      {a.risk && <span title="event / geopolitical risk">⚠️ </span>}
                      {a.title}
                    </p>
                    <div className="flex items-center gap-2 mt-1 text-[10px] text-slate-500">
                      <span className="truncate max-w-[140px]">{a.publisher}</span>
                      {a.time > 0 && <span>· {timeAgo(a.time)}</span>}
                    </div>
                  </div>
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}

      {news && news.articles.length > 0 && (
        <p className="text-[10px] text-slate-600 mt-2 pt-2 border-t border-white/8">
          Sentiment is a keyword heuristic over headlines — directional, not definitive. Source: {news.source}.
        </p>
      )}
    </div>
  );
}
