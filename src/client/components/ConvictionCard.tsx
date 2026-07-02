import type { Conviction } from "../lib/api";
import { fmt } from "../lib/format";

const ratingStyle: Record<string, { color: string; bg: string }> = {
  "strong-buy": { color: "#34d399", bg: "rgba(52,211,153,0.14)" },
  buy: { color: "#a3e635", bg: "rgba(163,230,53,0.14)" },
  hold: { color: "#fbbf24", bg: "rgba(251,191,36,0.14)" },
  reduce: { color: "#fb923c", bg: "rgba(251,146,60,0.14)" },
  avoid: { color: "#f87171", bg: "rgba(248,113,113,0.14)" },
  "no data": { color: "#9aa7b8", bg: "rgba(154,167,184,0.12)" },
};

// The fund-manager verdict: one blended conviction rating + score, the weighted
// pillar breakdown, and the bull/bear case — all deterministic, shown instantly.
export default function ConvictionCard({
  data,
  loading,
}: {
  data: Conviction | null;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="card p-5 animate-pulse">
        <div className="h-16 bg-white/5 rounded-xl mb-3" />
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-6 bg-white/5 rounded" />)}
        </div>
      </div>
    );
  }
  if (!data) return null;

  const rs = ratingStyle[data.rating] ?? ratingStyle["no data"];
  const score = data.score;
  // Gauge arc (0–100 over a 180° sweep).
  const angle = -90 + (score / 100) * 180;

  return (
    <div className="card p-5 fade-up" style={{ borderColor: `${rs.color}40` }}>
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-sm font-semibold flex items-center gap-2">🧠 Fund-manager view</h3>
        <span className="text-[10px] text-slate-500">conviction</span>
      </div>

      {/* rating + score gauge */}
      <div className="flex items-center gap-4 mb-3">
        <div className="relative shrink-0" style={{ width: 96, height: 56 }}>
          <svg viewBox="0 0 100 56" width="96" height="56">
            <path d="M8 52 A44 44 0 0 1 92 52" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="7" strokeLinecap="round" />
            <path
              d="M8 52 A44 44 0 0 1 92 52"
              fill="none"
              stroke={rs.color}
              strokeWidth="7"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${score} 100`}
              style={{ transition: "stroke-dasharray 0.6s ease" }}
            />
            <line
              x1="50" y1="52"
              x2={50 + 34 * Math.cos((angle * Math.PI) / 180)}
              y2={52 + 34 * Math.sin((angle * Math.PI) / 180)}
              stroke="#e6edf6" strokeWidth="2" strokeLinecap="round"
            />
            <circle cx="50" cy="52" r="3" fill="#e6edf6" />
          </svg>
          <div className="absolute inset-x-0 bottom-0 text-center text-lg font-bold tabular-nums" style={{ color: rs.color }}>
            {score}
          </div>
        </div>
        <div className="min-w-0">
          <div className="inline-flex items-center px-2.5 py-1 rounded-lg font-bold text-sm" style={{ background: rs.bg, color: rs.color }}>
            {data.ratingLabel}
          </div>
          <p className="text-[11px] text-slate-400 mt-1.5 leading-snug">{data.summary}</p>
        </div>
      </div>

      {/* pillar bars */}
      <div className="space-y-1.5 mb-3">
        {data.pillars.map((p) => (
          <div key={p.name}>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">{p.name}</span>
              <span className="text-slate-500 tabular-nums">{fmt(p.score, 0)}/{p.max}</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/8 overflow-hidden mt-0.5">
              <div
                className="h-full rounded-full"
                style={{ width: `${Math.max(3, (p.score / p.max) * 100)}%`, background: rs.color, opacity: 0.85 }}
                title={p.detail}
              />
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{p.detail}</div>
          </div>
        ))}
      </div>

      {/* bull / bear */}
      <div className="grid grid-cols-1 gap-2">
        {data.bull.length > 0 && (
          <div>
            <div className="text-[11px] font-semibold text-emerald-400 mb-1">Bull case</div>
            <ul className="space-y-0.5">
              {data.bull.map((b, i) => (
                <li key={i} className="flex gap-1.5 text-[11px] text-slate-300">
                  <span className="text-emerald-400 shrink-0">+</span>{b}
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.bear.length > 0 && (
          <div>
            <div className="text-[11px] font-semibold text-rose-400 mb-1">Bear case</div>
            <ul className="space-y-0.5">
              {data.bear.map((b, i) => (
                <li key={i} className="flex gap-1.5 text-[11px] text-slate-300">
                  <span className="text-rose-400 shrink-0">−</span>{b}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <p className="text-[10px] text-slate-600 mt-3 pt-2 border-t border-white/8 leading-relaxed">
        Blended conviction across quality, valuation, technicals &amp; sentiment. Educational only — not financial advice.
      </p>
    </div>
  );
}
