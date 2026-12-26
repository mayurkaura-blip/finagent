import type { AnalystView } from "../lib/api";

const consensusColor: Record<string, string> = {
  "Strong Buy": "#34d399",
  Buy: "#a3e635",
  Hold: "#fbbf24",
  Sell: "#fb923c",
  "Strong Sell": "#f87171",
};

const BUCKETS = [
  { key: "strongBuy", label: "Strong buy", color: "#34d399" },
  { key: "buy", label: "Buy", color: "#a3e635" },
  { key: "hold", label: "Hold", color: "#fbbf24" },
  { key: "sell", label: "Sell", color: "#fb923c" },
  { key: "strongSell", label: "Strong sell", color: "#f87171" },
] as const;

// Wall-Street consensus from Finnhub. Renders nothing until FINNHUB_API_KEY is set
// (or for non-US symbols without coverage).
export default function AnalystCard({ data }: { data: AnalystView | null }) {
  if (!data?.available || !data.counts) return null;
  const c = data.counts;
  const total = c.strongBuy + c.buy + c.hold + c.sell + c.strongSell;
  if (!total) return null;
  const color = consensusColor[data.consensus ?? ""] ?? "#9aa7b8";

  return (
    <div className="card p-4 fade-up">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold flex items-center gap-2">🏦 Analyst consensus</h3>
        <span className="chip" style={{ background: `${color}1a`, color }}>{data.consensus}</span>
      </div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-white/5 mb-2">
        {BUCKETS.map((b) => c[b.key] > 0 && (
          <div key={b.key} style={{ width: `${(c[b.key] / total) * 100}%`, background: b.color }} title={`${b.label}: ${c[b.key]}`} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400">
        {BUCKETS.map((b) => (
          <span key={b.key} className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: b.color }} />
            {b.label} {c[b.key]}
          </span>
        ))}
      </div>
      <p className="text-[10px] text-slate-600 mt-3">
        {total} analysts{data.period ? ` · ${data.period}` : ""} · Source: {data.source}. Wall-Street opinion, not a recommendation.
      </p>
    </div>
  );
}
