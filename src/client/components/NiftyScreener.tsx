import { useEffect, useState } from "react";
import { api, type NiftyScreenerRow } from "../lib/api";
import { fmt, pct, changeColor, stanceColor } from "../lib/format";

const trendIcon = (t: string) => t === "up" ? "▲" : t === "down" ? "▼" : "→";
const trendColor = (t: string) => t === "up" ? "#34d399" : t === "down" ? "#f87171" : "#9aa7b8";

const convictionDot = (c: string, i: number) =>
  i < (c === "high" ? 3 : c === "medium" ? 2 : 1) ? "●" : "○";

function TopAccumulate({ rows, onSelect }: { rows: NiftyScreenerRow[]; onSelect: (s: string) => void }) {
  const picks = rows.filter(r => r.stance === "accumulate").slice(0, 3);
  if (!picks.length) return null;
  return (
    <div className="mb-4">
      <div className="text-xs text-slate-400 uppercase tracking-wide font-semibold mb-2">
        Top setups right now
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {picks.map(r => (
          <button key={r.symbol} onClick={() => onSelect(r.yahooSymbol)}
            className="card p-3 text-left hover:bg-white/5 transition">
            <div className="flex items-center justify-between">
              <span className="font-bold">{r.symbol}</span>
              <span className="text-[9px] px-1.5 py-0.5 rounded font-bold uppercase"
                style={{ background: `${stanceColor[r.stance] ?? "#9aa7b8"}1a`, color: stanceColor[r.stance] ?? "#9aa7b8" }}>
                {r.stance}
              </span>
            </div>
            <div className="text-[10px] text-slate-500 truncate mt-0.5">{r.name}</div>
            <div className="mt-2 flex items-center gap-3 text-xs">
              <span style={{ color: trendColor(r.trend) }}>{trendIcon(r.trend)} {r.trend}</span>
              {r.rsi14 != null && <span className="text-slate-400">RSI {fmt(r.rsi14, 0)}</span>}
              {r.changePct != null && <span style={{ color: changeColor(r.changePct) }}>{r.changePct >= 0 ? "+" : ""}{fmt(r.changePct, 2)}%</span>}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

const INDEXES = {
  nifty: { label: "Nifty 50", exchange: "NSE", count: 20 },
  sensex: { label: "Sensex 30", exchange: "BSE", count: 30 },
} as const;
type IndexKey = keyof typeof INDEXES;

export default function NiftyScreener({ onSelect }: { onSelect: (sym: string) => void }) {
  const [index, setIndex] = useState<IndexKey>("nifty");
  const [rows, setRows] = useState<NiftyScreenerRow[] | null>(null);
  const [asOf, setAsOf] = useState("");
  const [error, setError] = useState("");
  const meta = INDEXES[index];

  useEffect(() => {
    let live = true;
    setRows(null);
    setError("");
    api.indiaScreener(index)
      .then(r => { if (live) { setRows(r.rows); setAsOf(r.asOf); } })
      .catch(e => { if (live) setError(String(e.message || e)); });
    return () => { live = false; };
  }, [index]);

  return (
    <div className="mt-6">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-bold">{meta.label} — Technical Screener</h2>
          <div className="flex items-center gap-1 bg-white/5 rounded-lg p-0.5">
            {(Object.keys(INDEXES) as IndexKey[]).map(k => (
              <button key={k} onClick={() => setIndex(k)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition ${index === k ? "bg-white/10 text-white" : "text-slate-400 hover:text-slate-200"}`}>
                {INDEXES[k].label}
              </button>
            ))}
          </div>
        </div>
        <span className="text-[10px] text-slate-500">{meta.exchange} prices · technical analysis · no SEC data</span>
      </div>

      {error && <div className="card p-3 text-sm text-rose-400 mb-3">{error}</div>}

      {!rows && !error && (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-10 bg-white/5 rounded-lg animate-pulse" />
          ))}
          <p className="text-xs text-slate-500 text-center pt-1">
            Computing technical signals for {meta.count} {meta.label} stocks… (cached after first load)
          </p>
        </div>
      )}

      {rows && rows.length > 0 && (
        <>
          <TopAccumulate rows={rows} onSelect={onSelect} />

          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm tabular-nums">
                <thead>
                  <tr className="text-slate-400 bg-white/3">
                    <th className="text-left font-medium px-3 py-2.5">Symbol</th>
                    <th className="text-left font-medium px-2 hidden sm:table-cell">Stance</th>
                    <th className="text-right font-medium px-2">Price ₹</th>
                    <th className="text-right font-medium px-2">Chg%</th>
                    <th className="text-center font-medium px-2">Trend</th>
                    <th className="text-right font-medium px-2 hidden md:table-cell">RSI</th>
                    <th className="text-right font-medium px-2 hidden lg:table-cell">Entry</th>
                    <th className="text-right font-medium px-2 hidden lg:table-cell">Stop</th>
                    <th className="text-right font-medium px-3 hidden lg:table-cell">Target</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => {
                    const sc = stanceColor[r.stance] ?? "#9aa7b8";
                    return (
                      <tr key={r.symbol} onClick={() => onSelect(r.yahooSymbol)}
                        className="border-t border-white/5 hover:bg-white/5 cursor-pointer transition">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold">{r.symbol}</div>
                          <div className="text-[10px] text-slate-500 truncate max-w-[140px] hidden sm:block">{r.name}</div>
                        </td>
                        <td className="px-2 hidden sm:table-cell">
                          <span className="chip" style={{ background: `${sc}1a`, color: sc }}>
                            {r.stance}
                          </span>
                        </td>
                        <td className="text-right px-2 font-semibold">
                          {r.price != null ? r.price.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                        </td>
                        <td className="text-right px-2 font-semibold"
                          style={{ color: changeColor(r.changePct) }}>
                          {r.changePct != null ? `${r.changePct >= 0 ? "+" : ""}${fmt(r.changePct, 2)}%` : "—"}
                        </td>
                        <td className="text-center px-2 font-bold text-sm"
                          style={{ color: trendColor(r.trend) }}>
                          {trendIcon(r.trend)}
                        </td>
                        <td className="text-right px-2 hidden md:table-cell">
                          <span style={{ color: r.rsi14 != null && r.rsi14 < 30 ? "#34d399" : r.rsi14 != null && r.rsi14 > 70 ? "#f87171" : "#9aa7b8" }}>
                            {r.rsi14 != null ? fmt(r.rsi14, 0) : "—"}
                          </span>
                        </td>
                        <td className="text-right px-2 hidden lg:table-cell">
                          {r.entry != null ? r.entry.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                        </td>
                        <td className="text-right px-2 hidden lg:table-cell text-rose-400">
                          {r.stop != null ? r.stop.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                        </td>
                        <td className="text-right px-3 hidden lg:table-cell text-emerald-400">
                          {r.target != null ? r.target.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <p className="text-[10px] text-slate-600 mt-2 leading-relaxed">
            {rows.length} {meta.label} stocks · {meta.exchange} prices · Technical analysis only (trend, RSI, MACD, entry/stop/target from Yahoo Finance).
            Buffett scorecard not available for Indian-listed companies (requires SEC EDGAR). Click any row for full analysis.
            {asOf ? ` Updated ${new Date(asOf).toLocaleTimeString()}.` : ""} Educational only — not financial advice.
          </p>
        </>
      )}
    </div>
  );
}
