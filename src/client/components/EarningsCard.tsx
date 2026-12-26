import type { EarningsInfo } from "../lib/api";
import { fmt, daysUntil } from "../lib/format";

const dateFmt = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });

const money = (n: number | null | undefined, ccy = "USD") => {
  if (n == null || !isFinite(n)) return "—";
  const sym = ccy === "USD" ? "$" : ccy === "INR" ? "₹" : "";
  const a = Math.abs(n);
  const v = a >= 1e12 ? `${(n / 1e12).toFixed(2)}T` : a >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(n / 1e6).toFixed(0)}M` : fmt(n);
  return `${sym}${v}${sym ? "" : ` ${ccy}`}`;
};

// Next earnings report + consensus estimates. Hidden for assets without earnings
// (ETFs, crypto, commodities, indices).
export default function EarningsCard({ data, loading }: { data: EarningsInfo | null; loading: boolean }) {
  if (loading) return <div className="card p-4 h-24 animate-pulse" />;
  if (!data?.available) return null;
  const ccy = data.currency ?? "USD";
  const days = data.next ? daysUntil(data.next) : null;
  const soon = days != null && days <= 7;

  return (
    <div className="card p-4 fade-up" style={soon ? { borderColor: "rgba(251,191,36,0.35)" } : undefined}>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold flex items-center gap-2">📅 Earnings</h3>
        {days != null && (
          <span className={`chip ${soon ? "bg-amber-400/15 text-amber-300" : "bg-white/5 text-slate-300"}`}>
            {days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}
          </span>
        )}
      </div>

      {data.next ? (
        <div className="mb-3">
          <div className="text-lg font-bold">{dateFmt(data.next)}</div>
          <div className="text-[11px] text-slate-500">
            {data.isEstimate ? "Estimated date — not yet confirmed by the company" : "Confirmed date"}
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-400 mb-3">Next report date not announced yet.</p>
      )}

      {(data.epsEstimate != null || data.revenueEstimate != null) && (
        <div className="grid grid-cols-2 gap-2 mb-3">
          <div className="rounded-lg bg-white/4 px-2.5 py-2">
            <div className="text-[10px] text-slate-500 uppercase tracking-wide">EPS estimate</div>
            <div className="text-sm font-semibold tabular-nums">{data.epsEstimate != null ? fmt(data.epsEstimate) : "—"}</div>
            {data.epsLow != null && data.epsHigh != null && (
              <div className="text-[10px] text-slate-500 tabular-nums">{fmt(data.epsLow)} – {fmt(data.epsHigh)}</div>
            )}
          </div>
          <div className="rounded-lg bg-white/4 px-2.5 py-2">
            <div className="text-[10px] text-slate-500 uppercase tracking-wide">Revenue estimate</div>
            <div className="text-sm font-semibold tabular-nums">{money(data.revenueEstimate, ccy)}</div>
            {data.revenueLow != null && data.revenueHigh != null && (
              <div className="text-[10px] text-slate-500 tabular-nums">{money(data.revenueLow, ccy)} – {money(data.revenueHigh, ccy)}</div>
            )}
          </div>
        </div>
      )}

      <p className="text-[10px] text-slate-600">
        {data.last ? `Last reported ${new Date(data.last).toLocaleDateString()}. ` : ""}
        Expect bigger price swings around the report. Source: {data.source}. Educational only — not financial advice.
      </p>
    </div>
  );
}
