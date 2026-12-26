import { useEffect, useState } from "react";
import { api, type IndiaMarketData, type IndiaIndexQuote, type NiftyMover } from "../lib/api";
import { fmt, pct, changeColor } from "../lib/format";
import NiftyScreener from "./NiftyScreener";

function IndexCard({ q }: { q: IndiaIndexQuote }) {
  const up = (q.changePct ?? 0) >= 0;
  return (
    <div className="card p-4 flex flex-col gap-1">
      <div className="text-xs text-slate-400 font-medium">{q.label}</div>
      <div className="text-xl font-bold tabular-nums">
        {q.price != null ? q.price.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
      </div>
      <div className="text-sm font-semibold tabular-nums" style={{ color: changeColor(q.changePct) }}>
        {q.changePct != null ? `${up ? "▲" : "▼"} ${Math.abs(q.changePct).toFixed(2)}%` : "—"}
      </div>
    </div>
  );
}

export default function IndiaMarket({ onSelect }: { onSelect: (sym: string) => void }) {
  const [data, setData] = useState<IndiaMarketData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.indiaIndices()
      .then(setData)
      .catch((e) => setError(String(e.message || e)));
  }, []);

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6 fade-up">
      {/* header */}
      <div className="flex items-start justify-between mb-4 flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">🇮🇳 India Markets</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            NSE / BSE · Nifty 50, Sensex, Bank Nifty · all prices in INR · source: Yahoo Finance
          </p>
        </div>
        {data?.marketStatus && (
          <div className={`flex items-center gap-2 px-3 py-1.5 rounded-lg ring-1 text-sm ${
            data.marketStatus.open
              ? "bg-emerald-500/10 ring-emerald-500/30 text-emerald-300"
              : "bg-white/5 ring-white/10 text-slate-400"
          }`}>
            <span className={`w-2 h-2 rounded-full ${data.marketStatus.open ? "bg-emerald-400" : "bg-slate-500"}`} />
            <span className="font-medium">{data.marketStatus.label}</span>
            <span className="text-xs opacity-70">· {data.marketStatus.next}</span>
          </div>
        )}
      </div>

      {error && <div className="card p-4 text-sm text-rose-400">Couldn't load: {error}</div>}

      {!data && !error && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {[0,1,2,3].map(i => <div key={i} className="h-24 bg-white/5 rounded-xl animate-pulse" />)}
        </div>
      )}

      {/* indices grid */}
      {data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
            {data.indices.map(q => <IndexCard key={q.symbol} q={q} />)}
          </div>

          {/* Nifty 50 screener */}
          <NiftyScreener onSelect={onSelect} />

          {/* search prompt */}
          <div className="card p-4 mb-6 flex items-center gap-3">
            <span className="text-2xl">🔍</span>
            <div>
              <div className="text-sm font-semibold">Search any NSE or BSE stock</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Type <span className="text-slate-200 font-mono">RELIANCE</span>, <span className="font-mono text-slate-200">TCS</span>, <span className="font-mono text-slate-200">INFY</span>, <span className="font-mono text-slate-200">HDFCBANK</span> or any NSE ticker in the search bar above — add <span className="font-mono text-slate-200">.BO</span> for BSE prices (e.g. <span className="font-mono text-slate-200">ITC.BO</span>). Full conviction, technical analysis, news sentiment, and ORB day-trade setup will load in the right panel.
              </div>
            </div>
          </div>

          {/* Nifty 50 top movers */}
          {data.movers.length > 0 && (
            <div>
              <div className="text-xs text-slate-400 uppercase tracking-wide font-semibold mb-2">
                Nifty 50 — top movers
              </div>
              <div className="card overflow-hidden">
                <table className="w-full text-sm tabular-nums">
                  <thead>
                    <tr className="text-slate-400 bg-white/3 text-xs">
                      <th className="text-left font-medium px-3 py-2">Symbol</th>
                      <th className="text-left font-medium px-2 hidden sm:table-cell">Name</th>
                      <th className="text-right font-medium px-3">Price (INR)</th>
                      <th className="text-right font-medium px-3">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.movers.map((m) => (
                      <tr
                        key={m.symbol}
                        onClick={() => onSelect(m.symbol + ".NS")}
                        className="border-t border-white/5 hover:bg-white/5 cursor-pointer transition"
                      >
                        <td className="px-3 py-2.5 font-semibold">{m.symbol}</td>
                        <td className="px-2 py-2.5 text-slate-400 hidden sm:table-cell text-xs truncate max-w-[180px]">{m.name}</td>
                        <td className="px-3 py-2.5 text-right">
                          {m.price != null ? m.price.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold" style={{ color: changeColor(m.changePct) }}>
                          {m.changePct != null ? `${m.changePct >= 0 ? "+" : ""}${m.changePct.toFixed(2)}%` : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[10px] text-slate-600 mt-2">
                Prices in INR · 15-min delayed during market hours · source: Yahoo Finance.
                Fundamental (Buffett scorecard) analysis is not available for NSE-listed companies (requires SEC EDGAR filings).
                Technical analysis, conviction ratings, news sentiment, and ORB day-trade setup are fully supported.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
