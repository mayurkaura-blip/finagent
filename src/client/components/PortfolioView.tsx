import { useEffect, useMemo, useRef, useState } from "react";
import { api, streamChat, type PfAnalysis, type PfMetrics, type PfTemplate, type SearchHit } from "../lib/api";
import { fmt } from "../lib/format";
import { Bubble } from "./ChatPanel";

type Mkt = "US" | "IN";
interface Row { symbol: string; weight: number }

const STORE = "finagent_portfolio_v1";
const pctS = (x: number | null | undefined, dp = 1, sign = false) => (x == null ? "—" : `${sign && x >= 0 ? "+" : ""}${(x * 100).toFixed(dp)}%`);
const money = (v: number | null | undefined, base: string) =>
  v == null || !isFinite(v) ? "—" : base === "INR" ? `₹${Math.round(v).toLocaleString("en-IN")}` : `$${Math.round(v).toLocaleString("en-US")}`;
const verdictColor: Record<string, string> = {
  "deep-value": "#34d399", undervalued: "#a3e635", fair: "#fbbf24", overvalued: "#fb923c", "very-overvalued": "#f87171", unknown: "#9aa7b8",
};
const classColor = (c: string) =>
  /equity|stock/.test(c) ? "#38bdf8" : /treasury|bond|tips/.test(c) ? "#a78bfa" : c === "cash" ? "#94a3b8" : /gold|silver/.test(c) ? "#fbbf24" : c === "commodities" ? "#fb923c" : c === "reit" ? "#34d399" : "#f472b6";
const TEMPLATE_ICON: Record<string, string> = { "all-weather": "🌦️", "buffett-rule": "🏛️", "buffett-today": "🧭" };

// "Investment Portfolio" tab: recommended Dalio / Buffett portfolios plus a
// builder that analyzes any mix of stocks and ETFs, with a grounded chat.
export default function PortfolioView() {
  const saved = useMemo(() => {
    try { return JSON.parse(localStorage.getItem(STORE) || "null") as { market: Mkt; amount: number; rows: Row[] } | null; } catch { return null; }
  }, []);
  const [market, setMarket] = useState<Mkt>(saved?.market ?? "US");
  const [amount, setAmount] = useState<number>(saved?.amount ?? 100_000);
  const [rec, setRec] = useState<PfTemplate[] | null>(null);
  const [recErr, setRecErr] = useState("");
  const [tab, setTab] = useState<PfTemplate["id"]>("all-weather");
  const [rows, setRows] = useState<Row[]>(saved?.rows ?? []);
  const [mine, setMine] = useState<PfAnalysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const builderRef = useRef<HTMLDivElement>(null);

  useEffect(() => { localStorage.setItem(STORE, JSON.stringify({ market, amount, rows })); }, [market, amount, rows]);
  useEffect(() => {
    let live = true;
    setRec(null);
    setRecErr("");
    const t = setTimeout(() => {
      api.portfolioRecommended(market, amount).then((r) => live && setRec(r.portfolios)).catch((e) => live && setRecErr(String(e.message || e)));
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [market, amount]);

  const total = rows.reduce((s, r) => s + (r.weight || 0), 0);
  const analyze = async () => {
    const holdings = rows.filter((r) => r.symbol && r.weight > 0);
    if (!holdings.length) return;
    setBusy(true);
    setErr("");
    try { setMine(await api.portfolioAnalyze({ holdings, amount, market })); } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(false); }
  };
  const useTemplate = (t: PfTemplate) => {
    setRows(t.holdings.map((h) => ({ symbol: h.symbol, weight: Math.round(h.weight * 1000) / 10 })));
    setMine(null);
    builderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const current = rec?.find((t) => t.id === tab) ?? null;
  const ccy = market === "IN" ? "INR" : "USD";

  return (
    <main className="flex-1 min-w-0 overflow-y-auto">
      <div className="max-w-6xl mx-auto p-4 sm:p-6 fade-up space-y-5">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">💼 Investment Portfolio</h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            Recommended portfolios built on Ray Dalio&rsquo;s All Weather (balanced across every economic season) and Warren Buffett&rsquo;s strategy,
            plus a builder to design and stress-test your own mix of stocks and ETFs.
          </p>
          <div className="flex flex-wrap items-center gap-3 mt-3">
            <div className="flex gap-1 bg-white/5 rounded-lg p-0.5">
              {(["US", "IN"] as const).map((m) => (
                <button key={m} onClick={() => { setMarket(m); setMine(null); }}
                  className={`px-3 py-1 rounded-md text-xs font-semibold ${market === m ? "bg-white/10 text-white" : "text-slate-400"}`}>
                  {m === "US" ? "🇺🇸 US-listed ETFs" : "🇮🇳 India (NSE) ETFs"}
                </button>
              ))}
            </div>
            <label className="text-xs text-slate-400 flex items-center gap-2">
              Amount to invest
              <input type="number" min={100} step={1000} value={amount} onChange={(e) => setAmount(Math.max(100, Number(e.target.value) || 0))}
                className="w-36 bg-white/5 border border-white/10 rounded-lg px-2 py-1 text-sm text-slate-100 outline-none focus:border-sky-400/50" />
              <span className="text-slate-500">{ccy}</span>
            </label>
          </div>
        </div>

        {/* ---------------- recommended */}
        <section>
          <div className="text-xs text-slate-400 mb-2 font-semibold uppercase tracking-wide">Recommended portfolios</div>
          {recErr && <div className="card p-4 text-sm text-rose-400">Couldn&rsquo;t load: {recErr}</div>}
          {!rec && !recErr && <div className="card p-6 h-64 animate-pulse" />}
          {rec && (
            <>
              <CompareTable list={rec} ccy={ccy} onPick={setTab} />
              <div className="flex flex-wrap gap-2 mt-4 mb-3">
                {rec.map((t) => (
                  <button key={t.id} onClick={() => setTab(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${tab === t.id ? "bg-sky-500/15 border-sky-400/40 text-sky-200" : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"}`}>
                    {TEMPLATE_ICON[t.id]} {t.name}
                  </button>
                ))}
              </div>
              {current && (
                <div className="card p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="max-w-3xl">
                      <h2 className="text-lg font-bold">{TEMPLATE_ICON[current.id]} {current.name}</h2>
                      <div className="text-[11px] text-slate-500">{current.author}</div>
                      <p className="text-sm text-sky-200 mt-1">{current.tagline}</p>
                    </div>
                    <button onClick={() => useTemplate(current)} className="px-3 py-1.5 rounded-lg bg-sky-500/80 hover:bg-sky-500 text-xs font-semibold">Customize in builder →</button>
                  </div>
                  <div className="grid md:grid-cols-2 gap-4 mt-3">
                    <div>
                      <div className="text-[11px] text-slate-400 font-semibold mb-1">The idea</div>
                      <ul className="space-y-1.5">{current.philosophy.map((p, i) => <li key={i} className="flex gap-2 text-xs text-slate-300 leading-relaxed"><span className="text-sky-400 shrink-0">•</span><span>{p}</span></li>)}</ul>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400 font-semibold mb-1">How to run it</div>
                      <ul className="space-y-1.5">{current.rules.map((p, i) => <li key={i} className="flex gap-2 text-xs text-slate-300 leading-relaxed"><span className="text-emerald-400 shrink-0">✓</span><span>{p}</span></li>)}</ul>
                    </div>
                  </div>
                  <AnalysisPanel a={current.analysis} />
                </div>
              )}
            </>
          )}
        </section>

        {/* ---------------- builder */}
        <section ref={builderRef}>
          <div className="text-xs text-slate-400 mb-2 font-semibold uppercase tracking-wide">Build your own portfolio</div>
          <div className="card p-4 sm:p-5">
            <p className="text-[11px] text-slate-500 mb-3">
              Add stocks or ETFs ({market === "IN" ? "NSE symbols end in .NS, e.g. NIFTYBEES.NS, RELIANCE.NS" : "e.g. VOO, QQQM, AAPL, TLT, GLDM"}), set target weights, and analyze.
              You get allocation and units at live prices, a backtest with annual rebalancing, risk contributions, Dalio&rsquo;s season balance and a Buffett valuation check of every holding.
            </p>
            <SymbolSearch onPick={(s) => !rows.some((r) => r.symbol === s) && setRows([...rows, { symbol: s, weight: 0 }])} />
            {rows.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {rows.map((r, i) => (
                  <div key={r.symbol} className="flex items-center gap-2">
                    <span className="w-32 font-semibold text-sm truncate">{r.symbol}</span>
                    <input type="range" min={0} max={100} step={0.5} value={r.weight}
                      onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)))} className="flex-1 accent-sky-400" />
                    <input type="number" min={0} max={100} step={0.5} value={r.weight}
                      onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, weight: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } : x)))}
                      className="w-20 bg-white/5 border border-white/10 rounded-md px-2 py-0.5 text-sm text-right" />
                    <span className="text-xs text-slate-500 w-4">%</span>
                    <button onClick={() => setRows(rows.filter((_, j) => j !== i))} className="text-slate-500 hover:text-rose-400 text-sm px-1" title="Remove">✕</button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <span className={`text-xs ${Math.abs(total - 100) < 0.01 ? "text-emerald-300" : "text-amber-300"}`}>Total {total.toFixed(1)}%</span>
                  {Math.abs(total - 100) >= 0.01 && total > 0 && (
                    <button onClick={() => setRows(rows.map((r) => ({ ...r, weight: Math.round((r.weight / total) * 1000) / 10 })))} className="text-[11px] text-sky-400 hover:underline">Scale to 100%</button>
                  )}
                  <button onClick={() => { setRows([]); setMine(null); }} className="text-[11px] text-slate-400 hover:underline">Clear</button>
                  <div className="flex-1" />
                  <button onClick={analyze} disabled={busy || total <= 0}
                    className="px-4 py-1.5 rounded-lg bg-sky-500/80 hover:bg-sky-500 disabled:opacity-40 text-sm font-semibold">{busy ? "Analyzing…" : "Analyze portfolio"}</button>
                </div>
              </div>
            )}
            {rec && rows.length === 0 && (
              <div className="flex flex-wrap gap-2 mt-3 text-[11px]">
                <span className="text-slate-500">Start from:</span>
                {rec.map((t) => <button key={t.id} onClick={() => useTemplate(t)} className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 hover:bg-white/10">{TEMPLATE_ICON[t.id]} {t.name}</button>)}
              </div>
            )}
            {err && <div className="text-xs text-rose-400 mt-2">{err}</div>}
            {mine && <AnalysisPanel a={mine} compare={rec ?? undefined} />}
          </div>
        </section>

        <PortfolioChat market={market} amount={amount} rows={rows} />
        <p className="text-[10px] text-slate-600 leading-relaxed">
          Backtests use monthly total returns (dividends reinvested) from Yahoo Finance with annual rebalancing; younger funds are extended with older funds of the same exposure
          (noted under each result). Valuations come from FinAgent&rsquo;s index engine and SEC-based stock scorecards. Past performance doesn&rsquo;t guarantee future results.
          Educational only — not financial advice.
        </p>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------- comparison
function CompareTable({ list, ccy, onPick }: { list: PfTemplate[]; ccy: string; onPick: (id: PfTemplate["id"]) => void }) {
  const bench = list[0]?.analysis.benchmarks[0];
  const rows: { name: string; id?: PfTemplate["id"]; m: PfMetrics | null; fee: number | null; bal: number | null }[] = [
    ...list.map((t) => ({ name: `${TEMPLATE_ICON[t.id]} ${t.name}`, id: t.id, m: t.analysis.backtest, fee: t.analysis.weightedFee, bal: t.analysis.seasonBalance })),
    ...(bench ? [{ name: `📈 ${bench.name}`, m: bench.metrics, fee: null, bal: null }] : []),
  ];
  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <tr className="text-slate-400 bg-white/3">
              <th className="text-left font-medium px-3 py-2">Portfolio</th>
              <th className="text-right font-medium px-2">Return/yr</th>
              <th className="text-right font-medium px-2">Volatility</th>
              <th className="text-right font-medium px-2">Worst fall</th>
              <th className="text-right font-medium px-2 hidden sm:table-cell">2008</th>
              <th className="text-right font-medium px-2 hidden sm:table-cell">2022</th>
              <th className="text-right font-medium px-2 hidden md:table-cell">Sharpe</th>
              <th className="text-right font-medium px-2 hidden md:table-cell">Season balance</th>
              <th className="text-right font-medium px-3 hidden md:table-cell">Fee</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} onClick={() => r.id && onPick(r.id)} className={`border-t border-white/5 ${r.id ? "cursor-pointer hover:bg-white/5" : "text-slate-400"}`}>
                <td className="px-3 py-2 font-semibold">{r.name}</td>
                <td className="text-right px-2">{pctS(r.m?.cagr)}</td>
                <td className="text-right px-2">{pctS(r.m?.vol)}</td>
                <td className="text-right px-2 text-rose-300">{pctS(r.m?.maxDD, 0)}</td>
                <td className="text-right px-2 hidden sm:table-cell">{pctS(r.m?.stress[0]?.r ?? null, 0, true)}</td>
                <td className="text-right px-2 hidden sm:table-cell">{pctS(r.m?.stress[2]?.r ?? null, 0, true)}</td>
                <td className="text-right px-2 hidden md:table-cell">{fmt(r.m?.sharpe ?? null, 2)}</td>
                <td className="text-right px-2 hidden md:table-cell">{r.bal != null ? `${r.bal}/100` : "—"}</td>
                <td className="text-right px-3 hidden md:table-cell">{r.fee != null ? `${r.fee.toFixed(2)}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-[10px] text-slate-500 px-3 py-1.5 border-t border-white/5">
        Backtest {list[0]?.analysis.backtest?.start ?? ""} → {list[0]?.analysis.backtest?.end ?? ""} in {ccy}, rebalanced yearly. Windows differ slightly by fund history — see each portfolio&rsquo;s notes.
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- analysis panel (shared)
function AnalysisPanel({ a, compare }: { a: PfAnalysis; compare?: PfTemplate[] }) {
  const b = a.backtest;
  return (
    <div className="mt-4 space-y-4">
      <AllocationTable a={a} />
      {b && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div>
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Return / yr" value={pctS(b.cagr)} />
              <Stat label="Volatility" value={pctS(b.vol)} />
              <Stat label="Worst fall" value={pctS(b.maxDD, 0)} tone="bad" />
              <Stat label="Worst year" value={`${b.worstYear.year} ${pctS(b.worstYear.r, 0, true)}`} />
              <Stat label="Best year" value={`${b.bestYear.year} ${pctS(b.bestYear.r, 0, true)}`} />
              <Stat label="Sharpe" value={fmt(b.sharpe, 2)} />
            </div>
            <div className="mt-3">
              <div className="text-[11px] text-slate-400 font-semibold mb-1">Stress tests</div>
              {b.stress.map((s) => (
                <div key={s.label} className="flex justify-between text-xs py-0.5 border-b border-white/5">
                  <span className="text-slate-400">{s.label}</span>
                  <span className="tabular-nums" style={{ color: s.r == null ? "#9aa7b8" : s.r >= 0 ? "#34d399" : "#f87171" }}>{pctS(s.r, 1, true)}</span>
                </div>
              ))}
              <div className="flex justify-between text-xs py-0.5"><span className="text-slate-400">Worst 12 months</span><span className="tabular-nums text-rose-300">{pctS(b.worst12m, 1, true)}</span></div>
            </div>
          </div>
          <GrowthChart a={a} compare={compare} />
        </div>
      )}
      <div className="grid lg:grid-cols-2 gap-4">
        <Seasons a={a} />
        <div>
          <div className="text-[11px] text-slate-400 font-semibold mb-1">Advisor notes</div>
          <ul className="space-y-1.5">
            {a.insights.map((x, i) => (
              <li key={i} className={`flex gap-2 text-xs leading-relaxed ${x.level === "warn" ? "text-amber-200" : x.level === "good" ? "text-emerald-200" : "text-slate-300"}`}>
                <span className="shrink-0">{x.level === "warn" ? "⚠" : x.level === "good" ? "✓" : "•"}</span><span>{x.text}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {a.notes.length > 0 && <ul className="space-y-0.5">{a.notes.map((n, i) => <li key={i} className="text-[10px] text-slate-500">• {n}</li>)}</ul>}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <div className="rounded-lg bg-white/4 px-2.5 py-2">
      <div className="text-[10px] text-slate-500 uppercase tracking-wide">{label}</div>
      <div className={`text-sm font-semibold tabular-nums ${tone === "bad" ? "text-rose-300" : ""}`}>{value}</div>
    </div>
  );
}

function AllocationTable({ a }: { a: PfAnalysis }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs tabular-nums">
        <thead>
          <tr className="text-slate-500">
            <th className="text-left font-medium py-1">Holding</th>
            <th className="text-left font-medium px-2 hidden md:table-cell">Role</th>
            <th className="text-right font-medium px-2">Weight</th>
            <th className="text-right font-medium px-2">Amount</th>
            <th className="text-right font-medium px-2 hidden sm:table-cell">Units</th>
            <th className="text-right font-medium px-2 hidden sm:table-cell">Fee</th>
            <th className="text-right font-medium px-2 hidden md:table-cell">Share of risk</th>
            <th className="text-left font-medium pl-2">Buffett check</th>
          </tr>
        </thead>
        <tbody>
          {a.holdings.map((h) => (
            <tr key={h.symbol} className="border-t border-white/5 align-top">
              <td className="py-1.5 pr-2">
                <div className="font-semibold flex items-center gap-1.5"><span className="w-2 h-2 rounded-full inline-block" style={{ background: classColor(h.assetClass) }} />{h.symbol.replace(/\.NS$/, "")}</div>
                <div className="text-[10px] text-slate-500 max-w-[220px] truncate" title={h.name}>{h.classLabel} · {h.name}</div>
                {h.why && <div className="text-[10px] text-slate-400 max-w-[260px] md:hidden">{h.why}</div>}
              </td>
              <td className="px-2 hidden md:table-cell max-w-[260px]">
                {h.role && <div className="text-[11px] text-sky-200">{h.role}</div>}
                {h.why && <div className="text-[10px] text-slate-500 leading-snug">{h.why}</div>}
              </td>
              <td className="text-right px-2">
                <div>{pctS(h.weight, 1)}</div>
                <div className="h-1 bg-white/5 rounded mt-0.5"><div className="h-1 rounded" style={{ width: `${h.weight * 100}%`, background: classColor(h.assetClass) }} /></div>
              </td>
              <td className="text-right px-2">{money(h.amount, a.base)}</td>
              <td className="text-right px-2 hidden sm:table-cell">{h.units != null ? (h.units >= 100 ? Math.floor(h.units).toLocaleString() : h.units.toFixed(2)) : "—"}</td>
              <td className="text-right px-2 hidden sm:table-cell">{h.expenseRatio != null ? `${h.expenseRatio}%` : "—"}</td>
              <td className="text-right px-2 hidden md:table-cell">{h.riskShare != null ? pctS(Math.max(0, h.riskShare), 0) : "—"}</td>
              <td className="pl-2">
                {h.lens.verdict ? (
                  <span className="chip whitespace-nowrap" title={h.lens.detail} style={{ background: `${verdictColor[h.lens.verdictKey ?? "unknown"]}1a`, color: verdictColor[h.lens.verdictKey ?? "unknown"] }}>
                    {h.lens.buyZone ? "BUY ZONE · " : ""}{h.lens.verdict}{h.lens.grade ? ` · ${h.lens.grade}` : ""}
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-500">{/treasury|bond|cash|tips|gold|silver|commod/.test(h.assetClass) ? "not valued on earnings" : "no valuation data"}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="text-[11px] text-slate-400 mt-1">
        Weighted fee <span className="text-slate-200">{a.weightedFee != null ? `${a.weightedFee.toFixed(2)}%/yr` : "—"}</span> · units at live prices{a.base === "USD" && a.holdings.some((h) => h.symbol.endsWith(".NS")) ? " (NSE prices converted to USD)" : ""}
      </div>
    </div>
  );
}

function GrowthChart({ a, compare }: { a: PfAnalysis; compare?: PfTemplate[] }) {
  const series = [
    { name: "This portfolio", color: "#38bdf8", pts: a.backtest?.growth ?? [] },
    ...a.benchmarks.map((b, i) => ({ name: b.name, color: i === 0 ? "#94a3b8" : "#64748b", pts: b.metrics.growth })),
    ...(compare ?? []).filter((t) => t.analysis.backtest).map((t, i) => ({ name: t.name, color: ["#fbbf24", "#34d399", "#f472b6"][i], pts: t.analysis.backtest!.growth.filter((g) => g.year >= (a.backtest?.growth[0]?.year ?? 0)) })),
  ].filter((s) => s.pts.length > 1);
  if (!series.length) return null;
  const years = [...new Set(series.flatMap((s) => s.pts.map((p) => p.year)))].sort((x, y) => x - y);
  // Rebase every line to 10,000 at the common start year.
  const y0 = Math.max(...series.map((s) => s.pts[0].year));
  const lines = series.map((s) => {
    const base = s.pts.find((p) => p.year === y0)?.value ?? s.pts[0].value;
    return { ...s, pts: s.pts.filter((p) => p.year >= y0).map((p) => ({ year: p.year, v: (p.value / base) * 10000 })) };
  });
  const W = 460, H = 200, padL = 44, padB = 18;
  const maxV = Math.max(...lines.flatMap((l) => l.pts.map((p) => p.v)));
  const minV = Math.min(...lines.flatMap((l) => l.pts.map((p) => p.v)));
  const xs = years.filter((y) => y >= y0);
  const X = (y: number) => padL + ((y - xs[0]) / Math.max(1, xs[xs.length - 1] - xs[0])) * (W - padL - 8);
  const lo = Math.log(Math.max(1, minV * 0.95)), hi = Math.log(maxV * 1.05);
  const Y = (v: number) => 6 + (1 - (Math.log(v) - lo) / (hi - lo)) * (H - padB - 6);
  const ticks = [minV, Math.sqrt(minV * maxV), maxV];
  return (
    <div>
      <div className="text-[11px] text-slate-400 font-semibold mb-1">Growth of {a.base === "INR" ? "₹" : "$"}10,000 (log scale, from {y0})</div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={padL} x2={W - 8} y1={Y(t)} y2={Y(t)} stroke="rgba(255,255,255,0.06)" />
            <text x={padL - 4} y={Y(t) + 3} textAnchor="end" fontSize="9" fill="#64748b">{Math.round(t / 1000)}k</text>
          </g>
        ))}
        {xs.filter((_, i) => i % Math.ceil(xs.length / 6) === 0).map((y) => <text key={y} x={X(y)} y={H - 4} fontSize="9" fill="#64748b" textAnchor="middle">{y}</text>)}
        {lines.map((l) => (
          <polyline key={l.name} fill="none" stroke={l.color} strokeWidth={l.name === "This portfolio" ? 2.2 : 1.3} strokeOpacity={l.name === "This portfolio" ? 1 : 0.8}
            points={l.pts.map((p) => `${X(p.year)},${Y(p.v)}`).join(" ")} />
        ))}
      </svg>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px]">
        {lines.map((l) => <span key={l.name} className="flex items-center gap-1"><span className="w-3 h-0.5 inline-block" style={{ background: l.color }} />{l.name} {money(l.pts[l.pts.length - 1].v, a.base)}</span>)}
      </div>
    </div>
  );
}

function Seasons({ a }: { a: PfAnalysis }) {
  const icon = ["📈", "📉", "🔥", "❄️"];
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <div className="text-[11px] text-slate-400 font-semibold">Dalio&rsquo;s four seasons — where the portfolio&rsquo;s risk is aimed</div>
        {a.seasonBalance != null && <span className={`chip ${a.seasonBalance >= 70 ? "bg-emerald-500/15 text-emerald-300" : a.seasonBalance >= 50 ? "bg-amber-400/15 text-amber-300" : "bg-rose-500/15 text-rose-300"}`}>balance {a.seasonBalance}/100</span>}
      </div>
      {a.seasons.map((s, i) => (
        <div key={s.name} className="flex items-center gap-2 text-[11px] py-0.5">
          <span className="w-36 shrink-0 text-slate-400">{icon[i]} {s.name}</span>
          <div className="flex-1 h-3 bg-white/5 rounded relative">
            <div className="absolute top-0 bottom-0 border-l border-dashed border-white/30" style={{ left: "25%" }} />
            <div className="h-3 rounded bg-sky-400/70" style={{ width: `${s.share * 100}%` }} />
          </div>
          <span className="w-10 text-right tabular-nums">{pctS(s.share, 0)}</span>
        </div>
      ))}
      <p className="text-[10px] text-slate-500 mt-1">Dashed line = an even 25% per season, the All Weather ideal. Based on each holding&rsquo;s share of portfolio risk.</p>
    </div>
  );
}

// ---------------------------------------------------------------- symbol search
function SymbolSearch({ onPick }: { onPick: (symbol: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  useEffect(() => {
    if (q.trim().length < 1) { setHits([]); return; }
    const t = setTimeout(() => api.search(q).then((r) => setHits(r.results)).catch(() => setHits([])), 250);
    return () => clearTimeout(t);
  }, [q]);
  const add = (s: string) => { const v = s.trim().toUpperCase(); if (v) onPick(v); setQ(""); setHits([]); };
  return (
    <div className="relative">
      <form onSubmit={(e) => { e.preventDefault(); add(hits[0]?.symbol ?? q); }} className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a stock or ETF to add (e.g. VOO, Apple, NIFTYBEES.NS)…"
          className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-sky-400/50" />
        <button type="submit" className="px-3 rounded-lg bg-white/10 hover:bg-white/15 text-sm font-semibold">Add</button>
      </form>
      {hits.length > 0 && (
        <div className="absolute z-20 left-0 right-16 mt-1 card p-1 max-h-64 overflow-y-auto">
          {hits.map((h) => (
            <button key={h.symbol} onClick={() => add(h.symbol)} className="w-full text-left px-2 py-1.5 rounded hover:bg-white/5 text-xs flex justify-between gap-2">
              <span><span className="font-semibold">{h.symbol}</span> <span className="text-slate-400">{h.name}</span></span>
              <span className="text-slate-500 uppercase text-[10px]">{h.assetType}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- chat
function PortfolioChat({ market, amount, rows }: { market: Mkt; amount: number; rows: Row[] }) {
  const [messages, setMessages] = useState<{ role: string; content: string }[]>([]);
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const [convId, setConvId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest" }); }, [messages, streaming]);

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    setInput("");
    setBusy(true);
    setMessages((m) => [...m, { role: "user", content: q }]);
    setStreaming("");
    try {
      const holdings = rows.filter((r) => r.weight > 0);
      const id = await streamChat(
        { conversationId: convId ?? undefined, message: q, portfolio: { holdings: holdings.length ? holdings : [{ symbol: market === "IN" ? "NIFTYBEES.NS" : "VOO", weight: 100 }], amount, market } },
        (full) => setStreaming(full),
      );
      setStreaming((final) => { setMessages((m) => [...m, { role: "assistant", content: final || "(no answer)" }]); return ""; });
      if (id) setConvId(id);
    } catch {
      setMessages((m) => [...m, { role: "assistant", content: "Sorry — couldn't reach the agent. Please try again." }]);
      setStreaming("");
    } finally {
      setBusy(false);
    }
  };
  const prompts = [
    "Which portfolio suits a 10-year investor who can't stomach a 40% drop?",
    "Compare All Weather with Buffett's 90/10 — when does each win?",
    rows.length ? "What are the biggest weaknesses of my portfolio and how would you fix them?" : "How should I split my money between these portfolios?",
    "How would this portfolio behave in a 1970s-style inflation?",
  ];
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold mb-1">💬 Ask the fund manager</h3>
      <p className="text-[11px] text-slate-500 mb-3">Answers use the analyses on this page — your portfolio (if built) and the three recommended portfolios.</p>
      {messages.length > 0 && (
        <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1 mb-3">
          {messages.map((m, i) => <Bubble key={i} role={m.role} content={m.content} />)}
          {busy && <Bubble role="assistant" content={streaming || "Thinking…"} streaming />}
          <div ref={endRef} />
        </div>
      )}
      {messages.length === 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {prompts.map((p) => <button key={p} onClick={() => ask(p)} disabled={busy} className="text-[11px] px-2.5 py-1 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 text-left">{p}</button>)}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="flex gap-2">
        <input value={input} onChange={(e) => setInput(e.target.value)} disabled={busy} placeholder="Ask about allocation, risk, rebalancing…"
          className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-sky-400/50" />
        <button type="submit" disabled={busy || !input.trim()} className="px-3 rounded-lg bg-sky-500/80 hover:bg-sky-500 disabled:opacity-40 text-sm font-semibold">Ask</button>
      </form>
    </div>
  );
}
