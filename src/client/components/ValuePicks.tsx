import { useEffect, useState } from "react";
import { api, type ScreenerRow } from "../lib/api";
import { fmt, bigUSD, gradeColor, valuationColor } from "../lib/format";
import { Term } from "./Tooltip";

// Full-width "Value Picks" screener: ranks a curated universe of quality US
// large-caps by Buffett-style quality + margin of safety. Undervalued, high-
// quality names rise to the top. Click a row to analyze it in depth.
export default function ValuePicks({ onSelect }: { onSelect: (sym: string) => void }) {
  const [rows, setRows] = useState<ScreenerRow[] | null>(null);
  const [asOf, setAsOf] = useState<string>("");
  const [error, setError] = useState<string>("");

  useEffect(() => {
    api
      .screener()
      .then((r) => {
        setRows(r.rows);
        setAsOf(r.asOf);
      })
      .catch((e) => setError(String(e.message || e)));
  }, []);

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6 fade-up">
      <div className="mb-4">
        <h1 className="text-xl font-bold flex items-center gap-2">🎩 Value Picks</h1>
        <p className="text-sm text-slate-400 mt-1 max-w-2xl">
          Quality US companies ranked by Warren Buffett-style principles — strong{" "}
          <Term>ROE</Term>, durable <Term>Gross margin</Term>, low <Term>Debt/Equity</Term>, real{" "}
          <Term>FCF</Term>, and a <Term>Margin of safety</Term> on price. Undervalued, high-quality
          names rise to the top. Click any row for the full scorecard.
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
            Crunching SEC filings for ~30 companies… (cached after first load)
          </p>
        </div>
      )}

      {rows && rows.length > 0 && (
        <>
          {/* highlight: top undervalued picks */}
          <TopPicks rows={rows} onSelect={onSelect} />

          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm tabular-nums">
                <thead>
                  <tr className="text-slate-400 bg-white/3">
                    <th className="text-left font-medium px-3 py-2.5">Company</th>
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
                        <div className="font-semibold">{r.symbol}</div>
                        <div className="text-[10px] text-slate-500 truncate max-w-[160px]">{r.name}</div>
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
            Ranked by quality + margin of safety. Source: SEC EDGAR 10-K filings{asOf ? ` · updated ${new Date(asOf).toLocaleDateString()}` : ""}.
            This is a curated educational watchlist, not a recommendation to buy or sell. Not financial advice — verify independently.
          </p>
        </>
      )}
    </div>
  );
}

// Top 3 undervalued, high-quality names as highlight cards.
function TopPicks({ rows, onSelect }: { rows: ScreenerRow[]; onSelect: (s: string) => void }) {
  const picks = rows
    .filter((r) => r.valuation === "undervalued" && (r.qualityScore ?? 0) >= 3)
    .slice(0, 3);
  if (picks.length === 0) return null;
  return (
    <div className="mb-4">
      <div className="text-xs text-slate-400 mb-2 font-semibold uppercase tracking-wide">
        Top value setups right now
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {picks.map((r) => (
          <button
            key={r.symbol}
            onClick={() => onSelect(r.symbol)}
            className="card p-3 text-left hover:bg-white/5 transition"
          >
            <div className="flex items-center justify-between">
              <span className="font-bold">{r.symbol}</span>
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
          </button>
        ))}
      </div>
    </div>
  );
}
