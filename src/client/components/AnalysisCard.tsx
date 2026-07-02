import type { Analysis } from "../lib/api";
import { fmt, pct, stanceColor, changeColor, convictionDots, assetColor } from "../lib/format";

// The centerpiece: live quote + long-term (value/macro) and short-term
// (technical) target blocks, stance, conviction, and signals.
export default function AnalysisCard({
  analysis,
  loading,
  onWatch,
  inWatchlist,
}: {
  analysis: Analysis | null;
  loading: boolean;
  onWatch: (sym: string) => void;
  inWatchlist: boolean;
}) {
  if (loading) {
    return (
      <div className="card p-5 animate-pulse">
        <div className="h-6 w-40 bg-white/10 rounded mb-3" />
        <div className="h-4 w-24 bg-white/10 rounded mb-6" />
        <div className="grid grid-cols-2 gap-4">
          <div className="h-28 bg-white/5 rounded-xl" />
          <div className="h-28 bg-white/5 rounded-xl" />
        </div>
      </div>
    );
  }
  if (!analysis) return null;

  const { quote: q, technicals: t, targets: tg, signals } = analysis;
  const sc = stanceColor[tg.stance] ?? "#94a3b8";

  return (
    <div className="card p-5 fade-up">
      {/* header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold">{q.symbol}</h2>
            <span className="chip" style={{ background: `${assetColor[q.assetType] ?? "#64748b"}22`, color: assetColor[q.assetType] ?? "#94a3b8" }}>
              {q.assetType}
            </span>
          </div>
          <div className="text-sm text-slate-400 truncate max-w-[260px]">{q.name}</div>
        </div>
        <div className="text-right">
          <div className="text-2xl font-bold tabular-nums">${fmt(q.price)}</div>
          <div className="text-sm font-semibold tabular-nums" style={{ color: changeColor(q.changePct) }}>
            {pct(q.changePct)}
          </div>
        </div>
      </div>

      {/* stance bar */}
      <div className="flex items-center justify-between mt-4 mb-4 px-3 py-2 rounded-xl" style={{ background: `${sc}14`, border: `1px solid ${sc}33` }}>
        <span className="text-sm">
          Stance: <strong style={{ color: sc }}>{tg.stance.toUpperCase()}</strong>
        </span>
        <span className="flex items-center gap-1 text-xs text-slate-400">
          conviction
          {[0, 1, 2].map((i) => (
            <span key={i} className="w-2 h-2 rounded-full" style={{ background: i < convictionDots(tg.conviction) ? sc : "rgba(255,255,255,0.15)" }} />
          ))}
        </span>
      </div>

      {/* target blocks */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-xl p-3 bg-white/5 border border-white/8">
          <div className="text-xs uppercase tracking-wide text-emerald-400 font-semibold mb-2">Long-term · value / macro</div>
          <Row label="Fair value" value={`$${fmt(tg.longTerm.fairValueLow)} – $${fmt(tg.longTerm.fairValueHigh)}`} />
          <Row label="Buy below" value={`$${fmt(tg.longTerm.buyBelow)}`} accent="#34d399" />
          <p className="text-[11px] text-slate-500 mt-2 leading-relaxed">{tg.longTerm.rationale}</p>
        </div>
        <div className="rounded-xl p-3 bg-white/5 border border-white/8">
          <div className="text-xs uppercase tracking-wide text-sky-400 font-semibold mb-2">Short-term · technical</div>
          <Row label="Entry" value={`$${fmt(tg.shortTerm.entry)}`} />
          <Row label="Stop" value={`$${fmt(tg.shortTerm.stop)}`} accent="#f87171" />
          <Row label="Target" value={`$${fmt(tg.shortTerm.target)}`} accent="#34d399" />
          <p className="text-[11px] text-slate-500 mt-2 leading-relaxed">{tg.shortTerm.rationale}</p>
        </div>
      </div>

      {/* indicators */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-4 text-center">
        <Metric label="Trend" value={t.trend} />
        <Metric label="RSI" value={fmt(t.rsi14, 0)} />
        <Metric label="SMA50" value={fmt(t.sma50)} />
        <Metric label="SMA200" value={fmt(t.sma200)} />
        <Metric label="Support" value={fmt(t.support)} />
        <Metric label="Resist." value={fmt(t.resistance)} />
      </div>

      {/* signals */}
      {signals.length > 0 && (
        <ul className="mt-4 space-y-1">
          {signals.slice(0, 5).map((s, i) => (
            <li key={i} className="text-xs text-slate-300 flex gap-2">
              <span className="text-sky-400">▸</span>
              {s}
            </li>
          ))}
        </ul>
      )}

      {/* footer */}
      <div className="flex items-center justify-between mt-4 pt-3 border-t border-white/8">
        <span className="text-[10px] text-slate-500">
          {q.source} · as of {new Date(q.asOf).toLocaleString()}
        </span>
        <button
          onClick={() => onWatch(q.symbol)}
          className={`text-xs px-3 py-1.5 rounded-lg font-semibold transition ${
            inWatchlist ? "bg-white/10 text-slate-300" : "bg-sky-500/20 text-sky-300 hover:bg-sky-500/30"
          }`}
        >
          {inWatchlist ? "★ In watchlist" : "+ Watchlist"}
        </button>
      </div>

      <p className="text-[10px] text-slate-600 mt-3 leading-relaxed">{analysis.disclaimer}</p>
    </div>
  );
}

function Row({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="flex items-center justify-between py-0.5">
      <span className="text-xs text-slate-400">{label}</span>
      <span className="text-sm font-semibold tabular-nums" style={accent ? { color: accent } : undefined}>
        {value}
      </span>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white/5 py-1.5">
      <div className="text-[10px] text-slate-500 uppercase">{label}</div>
      <div className="text-xs font-semibold capitalize tabular-nums">{value}</div>
    </div>
  );
}
