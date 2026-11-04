import { useEffect, useState } from "react";
import { api, type CleanScreenerRow } from "../lib/api";
import { fmt, bigUSD, gradeColor, valuationColor } from "../lib/format";
import { Term } from "./Tooltip";

// "Clean Picks" screener: companies that pass a business-activity exclusion
// (restricted industries identified by SIC code) AND three balance-sheet
// ratio tests widely used by ethically-screened investment products:
//   • Debt / Assets < 33 %
//   • (Cash + ST Investments) / Assets < 33 %
//   • Accounts Receivable / Assets < 45 %
// All inputs sourced from SEC 10-K filings (same free, keyless source as
// the Buffett scorecard). Ranked by quality + margin of safety.

function PurityBadge({ score }: { score: number }) {
  const color = score === 100 ? "#34d399" : score >= 80 ? "#a3e635" : "#fbbf24";
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1"
      style={{ color, background: `${color}14`, borderColor: `${color}40` }}
      title={`Purity score ${score}/100`}
    >
      ✦ {score}
    </span>
  );
}

export default function CleanPicks({ onSelect }: { onSelect: (sym: string) => void }) {
  const [rows, setRows] = useState<CleanScreenerRow[] | null>(null);
  const [asOf, setAsOf] = useState<string>("");
  const [error, setError] = useState<string>("");

  useEffect(() => {
    api
      .cleanScreener()
      .then((r) => { setRows(r.rows); setAsOf(r.asOf); })
      .catch((e) => setError(String(e.message || e)));
  }, []);

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6 fade-up">
      {/* header */}
      <div className="mb-4">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <span style={{ color: "#34d399" }}>✦</span> Clean Picks
        </h1>
        <p className="text-sm text-slate-400 mt-1 max-w-2xl">
          Stocks that pass a business-activity screen (by SEC SIC code) and three balance-sheet ratio tests:
          debt/assets &lt; 33 %, liquid assets/assets &lt; 33 %, and receivables/assets &lt; 45 %.
          Ranked by <Term>Quality score</Term> and <Term>Margin of safety</Term>.
          Source: <span className="text-slate-300">SEC EDGAR 10-K filings</span>.
        </p>
      </div>

      {error && (
        <div className="card p-4 text-sm text-rose-400">Couldn't load screener: {error}</div>
      )}

      {!rows && !error && (
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-12 bg-white/5 rounded-lg animate-pulse" />
          ))}
          <p className="text-xs text-slate-500 text-center pt-2">
            Screening SEC filings and computing purity scores… (cached after first load)
          </p>
        </div>
      )}

      {rows && rows.length === 0 && (
        <div className="card p-6 text-center">
          <p className="text-sm text-slate-400">No companies in the current universe passed all screens.</p>
        </div>
      )}

      {rows && rows.length > 0 && (
        <>
          {/* top picks highlight */}
          <TopCleanPicks rows={rows} onSelect={onSelect} />

          {/* full table */}
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm tabular-nums">
                <thead>
                  <tr className="text-slate-400 bg-white/3">
                    <th className="text-left font-medium px-3 py-2.5">Company</th>
                    <th className="text-center font-medium px-2 whitespace-nowrap">Purity</th>
                    <th className="text-center font-medium px-2"><Term>Grade</Term></th>
                    <th className="text-left font-medium px-2 hidden sm:table-cell">Valuation</th>
                    <th className="text-right font-medium px-2">Price</th>
                    <th className="text-right font-medium px-2"><Term>ROE</Term></th>
                    <th className="text-right font-medium px-2 hidden md:table-cell"><Term>Debt/Equity</Term></th>
                    <th className="text-right font-medium px-2 hidden lg:table-cell"><Term>FCF</Term></th>
                    <th className="text-right font-medium px-2 hidden md:table-cell"><Term>P/E</Term></th>
                    <th className="text-right font-medium px-3"><Term>Margin of safety</Term></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.symbol}
                      onClick={() => onSelect(r.symbol)}
                      className="border-t border-white/5 hover:bg-white/5 cursor-pointer transition"
                    >
                      <td className="px-3 py-2.5">
                        <div className="font-semibold flex items-center gap-2">
                          {r.symbol}
                          <span className="text-[9px] px-1.5 py-0.5 rounded font-bold" style={{ background: "#34d39914", color: "#34d399", border: "1px solid #34d39940" }}>CLEAN</span>
                        </div>
                        <div className="text-[10px] text-slate-500 truncate max-w-[160px]">{r.name}</div>
                      </td>
                      <td className="text-center px-2">
                        <PurityBadge score={r.purityScore} />
                      </td>
                      <td className="text-center px-2">
                        <span
                          className="inline-grid place-items-center w-6 h-6 rounded-md font-bold text-[11px]"
                          style={{ background: `${gradeColor[r.grade] ?? "#9aa7b8"}1a`, color: gradeColor[r.grade] ?? "#9aa7b8" }}
                        >
                          {r.grade}
                        </span>
                      </td>
                      <td className="px-2 hidden sm:table-cell">
                        <span className="chip" style={{ background: `${valuationColor[r.valuation] ?? "#9aa7b8"}1a`, color: valuationColor[r.valuation] ?? "#9aa7b8" }}>
                          {r.valuation}
                        </span>
                      </td>
                      <td className="text-right px-2">{r.price != null ? `$${fmt(r.price, 0)}` : "—"}</td>
                      <td className="text-right px-2">{r.roe != null ? `${fmt(r.roe, 0)}%` : "—"}</td>
                      <td className="text-right px-2 hidden md:table-cell">{fmt(r.debtToEquity, 2)}</td>
                      <td className="text-right px-2 hidden lg:table-cell">{bigUSD(r.fcf)}</td>
                      <td className="text-right px-2 hidden md:table-cell">{fmt(r.pe, 1)}</td>
                      <td className="text-right px-3" style={{ color: r.marginOfSafety != null ? (r.marginOfSafety >= 0 ? "#34d399" : "#f87171") : "#9aa7b8" }}>
                        {r.marginOfSafety != null ? `${r.marginOfSafety >= 0 ? "+" : ""}${fmt(r.marginOfSafety, 0)}%` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <p className="text-[10px] text-slate-600 mt-3 leading-relaxed">
            {rows.length} name(s) cleared all four screens. Source: {asOf ? `SEC EDGAR · updated ${new Date(asOf).toLocaleDateString()}` : "SEC EDGAR"}.
            Screening criteria do not constitute financial advice. Verify independently before acting.
          </p>
        </>
      )}
    </div>
  );
}

// Top 3 clean + undervalued names as highlight cards.
function TopCleanPicks({ rows, onSelect }: { rows: CleanScreenerRow[]; onSelect: (s: string) => void }) {
  const picks = rows
    .filter((r) => r.valuation === "undervalued" && (r.qualityScore ?? 0) >= 2.5)
    .slice(0, 3);
  if (!picks.length) return null;
  return (
    <div className="mb-4">
      <div className="text-xs text-slate-400 mb-2 font-semibold uppercase tracking-wide">
        Top clean value setups right now
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {picks.map((r) => (
          <button
            key={r.symbol}
            onClick={() => onSelect(r.symbol)}
            className="card p-3 text-left hover:bg-white/5 transition"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-bold">{r.symbol}</span>
                <span className="text-[9px] px-1 rounded font-bold" style={{ background: "#34d39914", color: "#34d399" }}>CLEAN</span>
              </div>
              <span
                className="inline-grid place-items-center w-6 h-6 rounded-md font-bold text-[11px]"
                style={{ background: `${gradeColor[r.grade] ?? "#9aa7b8"}1a`, color: gradeColor[r.grade] ?? "#9aa7b8" }}
              >
                {r.grade}
              </span>
            </div>
            <div className="text-[10px] text-slate-500 truncate mt-0.5">{r.name}</div>
            <div className="mt-2 text-emerald-400 text-sm font-semibold">
              {r.marginOfSafety != null ? `+${fmt(r.marginOfSafety, 0)}% margin of safety` : ""}
            </div>
            <div className="mt-0.5">
              <PurityBadge score={r.purityScore} />
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
