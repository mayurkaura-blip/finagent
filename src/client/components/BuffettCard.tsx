import type { Scorecard } from "../lib/api";
import { fmt, pct, bigUSD, gradeColor, valuationColor, checkColor } from "../lib/format";
import { Term } from "./Tooltip";

// Visual Buffett-style value scorecard: grade, plain-English verdict, the
// 6-point quality/value checklist, intrinsic-value-vs-price bar, key metrics,
// and a short financial history. Built for a novice — every term is hoverable.
export default function BuffettCard({
  data,
  loading,
}: {
  data: Scorecard | null;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="card p-5 animate-pulse">
        <div className="h-6 w-40 bg-white/10 rounded mb-3" />
        <div className="h-20 bg-white/5 rounded-xl mb-3" />
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-8 bg-white/5 rounded-lg" />
          ))}
        </div>
      </div>
    );
  }
  if (!data) return null;

  if (!data.covered) {
    return (
      <div className="card p-5 fade-up">
        <h3 className="text-sm font-semibold flex items-center gap-2 mb-2">
          🎩 Value scorecard
        </h3>
        <p className="text-xs text-slate-400 leading-relaxed">{data.reason}</p>
        <p className="text-[10px] text-slate-600 mt-3">
          Buffett-style fundamentals cover US-listed companies that file with the SEC (stocks, not ETFs/crypto/funds).
        </p>
      </div>
    );
  }

  const g = data.grade;
  const gc = gradeColor[g] ?? "#9aa7b8";
  const vc = valuationColor[data.valuation] ?? "#9aa7b8";
  const m = data.metrics;

  // Intrinsic-value bar geometry.
  const lo = data.intrinsicLow ?? 0;
  const hi = data.intrinsicHigh ?? 0;
  const price = data.price ?? 0;
  const barMin = Math.min(lo, price) * 0.92;
  const barMax = Math.max(hi, price) * 1.08;
  const span = barMax - barMin || 1;
  const xpos = (v: number) => `${Math.max(0, Math.min(100, ((v - barMin) / span) * 100))}%`;

  return (
    <div className="card p-5 fade-up">
      {/* header: grade + verdict */}
      <div className="flex items-start gap-3 mb-3">
        <div
          className="shrink-0 w-14 h-14 rounded-xl grid place-items-center font-black text-2xl"
          style={{ background: `${gc}1a`, color: gc, border: `2px solid ${gc}55` }}
          title="Overall grade"
        >
          {g}
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold flex items-center gap-1.5">
            🎩 <Term>Value scorecard</Term>
          </h3>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <span className="chip" style={{ background: `${vc}1a`, color: vc }}>
              {data.valuation}
            </span>
            {data.marginOfSafety != null && (
              <span className="text-[11px] text-slate-400">
                <Term>Margin of safety</Term>:{" "}
                <span style={{ color: data.marginOfSafety >= 0 ? "#34d399" : "#f87171" }}>
                  {data.marginOfSafety >= 0 ? "+" : ""}
                  {fmt(data.marginOfSafety, 0)}%
                </span>
              </span>
            )}
            {data.qualityScore != null && (
              <span className="text-[11px] text-slate-400">
                <Term>Quality score</Term>: {fmt(data.qualityScore, 1)}/5
              </span>
            )}
          </div>
        </div>
      </div>

      {/* plain-English verdict */}
      <div className="rounded-xl p-3 mb-4 text-xs leading-relaxed" style={{ background: `${gc}0d`, border: `1px solid ${gc}33` }}>
        <span className="font-semibold" style={{ color: gc }}>
          Would a value investor buy?{" "}
        </span>
        {data.verdict}
      </div>

      {/* intrinsic value vs price */}
      {lo > 0 && hi > 0 && price > 0 && (
        <div className="mb-4">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
            <span><Term>Intrinsic value</Term> estimate</span>
            <span>{fmt(lo, 0)} – {fmt(hi, 0)}</span>
          </div>
          <div className="relative h-7 rounded-lg bg-white/5 overflow-hidden">
            {/* fair-value band */}
            <div
              className="absolute top-0 bottom-0 bg-emerald-500/25"
              style={{ left: xpos(lo), width: `calc(${xpos(hi)} - ${xpos(lo)})` }}
            />
            {/* price marker */}
            <div className="absolute top-0 bottom-0 w-0.5 bg-white" style={{ left: xpos(price) }} />
            <div
              className="absolute -top-0.5 text-[9px] font-bold px-1 rounded bg-white text-slate-900 -translate-x-1/2"
              style={{ left: xpos(price) }}
            >
              ${fmt(price, 0)}
            </div>
          </div>
          <div className="flex justify-between text-[9px] text-slate-500 mt-1">
            <span>cheaper ←</span>
            <span className="text-emerald-400/80">estimated fair value</span>
            <span>→ pricier</span>
          </div>
          {data.valuationNote && (
            <p className="text-[10px] text-slate-500 mt-1.5 italic">{data.valuationNote}</p>
          )}
        </div>
      )}

      {/* checklist */}
      <div className="space-y-1.5 mb-4">
        {data.checks.map((c, i) => (
          <div key={i} className="flex items-start gap-2 text-xs">
            <span
              className="shrink-0 w-4 h-4 rounded-full grid place-items-center text-[10px] font-bold mt-0.5"
              style={{ background: `${checkColor[c.status]}22`, color: checkColor[c.status] }}
            >
              {c.status === "pass" ? "✓" : c.status === "partial" ? "~" : "✗"}
            </span>
            <div className="min-w-0">
              <span className="text-slate-200">{checkLabel(c.label)}</span>
              <span className="text-slate-500"> — {c.detail}</span>
            </div>
          </div>
        ))}
      </div>

      {/* key metrics grid */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        <Metric label="ROE" value={m.roe != null ? `${fmt(m.roe, 0)}%` : "—"} />
        <Metric label="P/E" value={fmt(m.pe, 1)} />
        <Metric label="Debt/Equity" value={fmt(m.debtToEquity, 2)} />
        <Metric label="Gross margin" value={m.grossMargin != null ? `${fmt(m.grossMargin, 0)}%` : "—"} />
        <Metric label="FCF" value={bigUSD(m.fcf)} plain />
        <Metric label="EPS growth" value={m.epsCagr != null ? `${fmt(m.epsCagr, 0)}%/yr` : "—"} />
      </div>

      {/* financial history */}
      {data.table.length > 0 && (
        <div className="mb-3">
          <div className="text-[11px] text-slate-400 mb-1.5 font-semibold">Financial history</div>
          <div className="overflow-x-auto">
            <table className="w-full text-[10px] tabular-nums">
              <thead>
                <tr className="text-slate-500">
                  <th className="text-left font-medium py-1">FY</th>
                  <th className="text-right font-medium">Revenue</th>
                  <th className="text-right font-medium">Net income</th>
                  <th className="text-right font-medium">FCF</th>
                  <th className="text-right font-medium">EPS</th>
                </tr>
              </thead>
              <tbody>
                {data.table.map((r) => (
                  <tr key={r.year} className="border-t border-white/5">
                    <td className="text-left py-1 text-slate-400">{r.year}</td>
                    <td className="text-right">{bigUSD(r.revenue)}</td>
                    <td className="text-right">{bigUSD(r.netIncome)}</td>
                    <td className="text-right">{bigUSD(r.fcf)}</td>
                    <td className="text-right">{r.eps != null ? `$${fmt(r.eps, 2)}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <p className="text-[10px] text-slate-600 leading-relaxed pt-2 border-t border-white/8">
        Fundamentals from {data.source}, FY{data.fiscalYear}. Intrinsic value is an estimate from multiple methods, not a price prediction. {data.disclaimer}
      </p>
    </div>
  );
}

// Make checklist labels novice-friendly by linking key terms.
function checkLabel(label: string) {
  if (label.includes("returns on capital")) return <><Term tip="How much profit the company makes on the money invested in it. High = a great business.">High returns on capital</Term></>;
  if (label.includes("margins")) return <><Term>Gross margin</Term>{" & durability"}</>;
  if (label.includes("debt")) return <>Conservative <Term>Debt/Equity</Term></>;
  if (label.includes("cash flow")) return <>Strong <Term>FCF</Term></>;
  if (label.includes("earnings")) return <>Consistent <Term>EPS growth</Term></>;
  if (label.includes("Margin of safety")) return <><Term>Margin of safety</Term> (price)</>;
  return <span>{label}</span>;
}

function Metric({ label, value, plain }: { label: string; value: string; plain?: boolean }) {
  return (
    <div className="rounded-lg bg-white/5 px-2 py-1.5">
      <div className="text-[10px] text-slate-500">
        {plain ? label : <Term>{label}</Term>}
      </div>
      <div className="text-xs font-semibold tabular-nums">{value}</div>
    </div>
  );
}
