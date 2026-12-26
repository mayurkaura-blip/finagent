import { useEffect, useState } from "react";
import { api, type EtfInfo, type SectorAnalysis, type SectorList, type SectorSummary, type VerdictKey } from "../lib/api";
import { bigUSD, checkColor, fmt, gradeColor } from "../lib/format";

const verdictColor: Record<VerdictKey, string> = {
  "deep-value": "#34d399",
  undervalued: "#a3e635",
  fair: "#fbbf24",
  overvalued: "#fb923c",
  "very-overvalued": "#f87171",
  unknown: "#9aa7b8",
};
const pctS = (x: number | null | undefined, dp = 1, sign = false) =>
  x == null ? "—" : `${sign && x >= 0 ? "+" : ""}${(x * 100).toFixed(dp)}%`;
const perDollar = (pv: number | null) => (pv == null ? "—" : pv < 1 ? `${Math.round(pv * 100)}¢` : `$${pv.toFixed(2)}`);

// "Sectors" tab: every index ranked by price-to-fair-value, with the full
// Buffett-style breakdown of the selected index in the right-hand pane.
export default function SectorsView() {
  const [list, setList] = useState<SectorList | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<SectorAnalysis | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      api.sectors()
        .then((r) => {
          if (!live) return;
          setList(r);
          setSelected((s) => s ?? r.rows.find((x) => x.id === "SPY")?.id ?? r.rows[0]?.id ?? null);
          if (r.status === "building") timer = setTimeout(load, 5000);
        })
        .catch((e) => live && setError(String(e.message || e)));
    load();
    return () => { live = false; clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    setDetailLoading(true);
    api.sector(selected)
      .then((d) => live && setDetail(d))
      .catch(() => live && setDetail(null))
      .finally(() => live && setDetailLoading(false));
    return () => { live = false; };
  }, [selected]);

  const rows = list?.rows ?? [];
  const sp500 = rows.find((r) => r.id === "SPY");

  return (
    <div className="flex flex-col lg:flex-row flex-1 min-h-0 min-w-0 overflow-y-auto lg:overflow-hidden">
      <main className="lg:flex-1 min-w-0 lg:overflow-y-auto lg:border-r border-white/8">
        <div className="max-w-5xl mx-auto p-4 sm:p-6 fade-up">
          <h1 className="text-xl font-bold flex items-center gap-2">📊 Sector &amp; Index Value</h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            What is a whole index worth? Each index is valued like one combined business: 10 years of P/E history, earnings growth,
            normalized &ldquo;fair&rdquo; earnings, and three fair-value methods — then today&rsquo;s price is compared with that value.
            Select a row for the full breakdown.
          </p>

          {error && <div className="card p-4 mt-4 text-sm text-rose-400">Couldn&rsquo;t load: {error}</div>}

          {list?.status === "building" && (
            <div className="card p-4 mt-4">
              <div className="text-sm font-semibold mb-1">Building the 10-year dataset…</div>
              <p className="text-xs text-slate-400 mb-3">
                First run only: reading ~130 SEC filings datasets and ~500 price histories. Refreshes weekly after that.
              </p>
              <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                <div className="h-full bg-sky-400 transition-all" style={{ width: `${list.total ? (list.progress / list.total) * 100 : 3}%` }} />
              </div>
              <div className="text-[10px] text-slate-500 mt-1">{list.progress}/{list.total || "…"} steps</div>
            </div>
          )}

          {!list && !error && (
            <div className="space-y-2 mt-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-12 bg-white/5 rounded-lg animate-pulse" />)}</div>
          )}

          {rows.length > 0 && (
            <>
              {sp500 && <Baseline s={sp500} />}
              <Cheapest rows={rows} onSelect={setSelected} />
              <div className="card overflow-hidden mt-4">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm tabular-nums">
                    <thead>
                      <tr className="text-slate-400 bg-white/3">
                        <th className="text-left font-medium px-3 py-2.5">Index / sector</th>
                        <th className="text-right font-medium px-2">P/E</th>
                        <th className="text-right font-medium px-2 hidden md:table-cell">10-yr median</th>
                        <th className="text-right font-medium px-2">Pay per $1</th>
                        <th className="text-left font-medium px-2">Verdict</th>
                        <th className="text-center font-medium px-2 hidden sm:table-cell">Quality</th>
                        <th className="text-right font-medium px-3 hidden md:table-cell">EPS growth</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => {
                        const vc = verdictColor[r.verdictKey];
                        return (
                          <tr key={r.id} onClick={() => setSelected(r.id)}
                            className={`border-t border-white/5 cursor-pointer transition ${selected === r.id ? "bg-sky-500/10" : "hover:bg-white/5"}`}>
                            <td className="px-3 py-2.5">
                              <div className="font-semibold flex items-center gap-1.5">
                                {r.name}
                                {r.kind === "broad" && <span className="text-[9px] px-1 rounded bg-white/10 text-slate-300">INDEX</span>}
                                {r.flags > 0 && <span title="Has a warning flag" className="text-amber-300 text-[10px]">⚠</span>}
                              </div>
                              <div className="text-[10px] text-slate-500">{r.etf}{r.expenseRatio != null ? ` · ${r.expenseRatio}% fee` : ""}</div>
                            </td>
                            <td className="text-right px-2">{fmt(r.pe, 1)}</td>
                            <td className="text-right px-2 hidden md:table-cell text-slate-400">{fmt(r.medianPE, 1)}</td>
                            <td className="text-right px-2 font-semibold" style={{ color: vc }}>{perDollar(r.priceToValue)}</td>
                            <td className="px-2"><span className="chip whitespace-nowrap" style={{ background: `${vc}1a`, color: vc }}>{r.verdict}</span></td>
                            <td className="text-center px-2 hidden sm:table-cell">
                              <span className="inline-grid place-items-center w-6 h-6 rounded-md font-bold text-[11px]" style={{ background: `${gradeColor[r.grade]}1a`, color: gradeColor[r.grade] }}>{r.grade}</span>
                            </td>
                            <td className="text-right px-3 hidden md:table-cell">{pctS(r.trendGrowth)}/yr</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="text-[10px] text-slate-600 mt-3 leading-relaxed">
                Ranked from cheapest to most expensive versus estimated fair value. Fundamentals: SEC EDGAR filings of each index&rsquo;s current members
                (today&rsquo;s constituents back-cast, so history has survivorship bias); prices: Yahoo Finance; holdings: State Street SPDR daily files; rates: FRED.
                {list?.status === "refreshing" ? " Weekly data refresh in progress." : ""} Educational only — not financial advice.
              </p>
            </>
          )}
        </div>
      </main>

      <section className="w-full lg:w-[440px] shrink-0 lg:overflow-y-auto p-4 space-y-4">
        {detailLoading && !detail ? (
          <div className="card p-5 h-64 animate-pulse" />
        ) : detail ? (
          <SectorDetail a={detail} />
        ) : (
          <div className="card p-6 text-center text-sm text-slate-400">Select an index to see its valuation.</div>
        )}
      </section>
    </div>
  );
}

function Baseline({ s }: { s: SectorSummary }) {
  const vc = verdictColor[s.verdictKey];
  return (
    <div className="card p-3 mt-4 flex items-center gap-3 text-sm">
      <span className="text-lg">🧭</span>
      <div className="min-w-0">
        <div className="font-semibold">Market baseline — S&amp;P 500 is <span style={{ color: vc }}>{s.verdict.toLowerCase()}</span> ({perDollar(s.priceToValue)} per $1)</div>
        <div className="text-[11px] text-slate-400">Buffett&rsquo;s default is a low-cost S&amp;P 500 fund. A sector only earns a place if it is clearly cheaper than this with good quality.</div>
      </div>
    </div>
  );
}

function Cheapest({ rows, onSelect }: { rows: SectorSummary[]; onSelect: (id: string) => void }) {
  const picks = rows.filter((r) => r.priceToValue != null).slice(0, 3);
  if (!picks.length) return null;
  return (
    <div className="mt-4">
      <div className="text-xs text-slate-400 mb-2 font-semibold uppercase tracking-wide">Cheapest versus fair value right now</div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {picks.map((r) => {
          const vc = verdictColor[r.verdictKey];
          return (
            <button key={r.id} onClick={() => onSelect(r.id)} className="card p-3 text-left hover:bg-white/5 transition">
              <div className="flex items-center justify-between">
                <span className="font-bold">{r.name}</span>
                {r.buyZone && <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">BUY ZONE</span>}
              </div>
              <div className="text-[10px] text-slate-500">{r.etf}</div>
              <div className="mt-2 text-lg font-bold" style={{ color: vc }}>{perDollar(r.priceToValue)} <span className="text-xs font-medium text-slate-400">per $1 of value</span></div>
              <div className="text-[11px]" style={{ color: vc }}>{r.verdict}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- right pane
function SectorDetail({ a }: { a: SectorAnalysis }) {
  const vc = verdictColor[a.verdictKey];
  return (
    <>
      <VerdictCard a={a} vc={vc} />
      {a.flags.length > 0 && (
        <div className="card p-4 space-y-2">
          {a.flags.map((f, i) => (
            <div key={i} className={`text-xs leading-relaxed flex gap-2 ${f.level === "warn" ? "text-amber-300" : "text-slate-400"}`}>
              <span>{f.level === "warn" ? "⚠" : "ℹ"}</span><span>{f.text}</span>
            </div>
          ))}
        </div>
      )}
      <PeHistory a={a} />
      <EarningsCard a={a} />
      <FairValueCard a={a} />
      <QualityCard a={a} />
      <EtfCard a={a} />
      <p className="text-[10px] text-slate-600 leading-relaxed px-1">
        {a.constituents} companies · {Math.round(a.coverage * 100)}% of index weight with usable data · holdings as of {a.holdingsAsOf} ·
        fundamentals through {a.dataAsOf.fundamentalsThrough} + trailing 12 months · data refreshed {new Date(a.dataAsOf.refreshedAt).toLocaleDateString()}.
        History uses today&rsquo;s members (survivorship bias). {a.disclaimer}
      </p>
    </>
  );
}

function VerdictCard({ a, vc }: { a: SectorAnalysis; vc: string }) {
  const fv = a.fairValue;
  const e = a.current?.earningsTTM;
  // Fair-value range on the P/E scale (vs trailing earnings) with today's P/E marked.
  const lo = fv && e ? fv.low / e : null, hi = fv && e ? fv.high / e : null, mid = fv?.fairPE ?? null, cur = a.current?.pe ?? null;
  const scaleMin = lo != null && cur != null ? Math.min(lo, cur) * 0.85 : 0;
  const scaleMax = hi != null && cur != null ? Math.max(hi, cur) * 1.1 : 1;
  const pos = (x: number) => `${((x - scaleMin) / (scaleMax - scaleMin)) * 100}%`;
  return (
    <div className="card p-5 fade-up" style={{ borderColor: `${vc}40` }}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-bold">{a.name}</h3>
          <div className="text-[11px] text-slate-500">{a.blurb}</div>
        </div>
        <span className={`chip shrink-0 ${a.confidence === "high" ? "bg-emerald-500/10 text-emerald-300" : a.confidence === "medium" ? "bg-amber-400/10 text-amber-300" : "bg-rose-500/10 text-rose-300"}`}>
          {a.confidence} confidence
        </span>
      </div>

      <div className="flex items-end gap-3 mt-4">
        <div className="text-4xl font-black tabular-nums" style={{ color: vc }}>{perDollar(a.priceToValue)}</div>
        <div className="pb-1">
          <div className="text-xs text-slate-400">paid per $1 of fair value</div>
          <span className="chip mt-0.5" style={{ background: `${vc}1a`, color: vc }}>{a.verdict}</span>
        </div>
      </div>
      {a.discount != null && (
        <div className="text-sm mt-1" style={{ color: vc }}>
          {a.discount >= 0 ? `${pctS(a.discount, 0)} discount to fair value` : `${pctS(-a.discount, 0)} premium over fair value`}
        </div>
      )}

      {lo != null && hi != null && mid != null && cur != null && (
        <div className="mt-4">
          <div className="relative h-8">
            <div className="absolute top-3 h-2 rounded-full bg-emerald-400/25" style={{ left: pos(lo), width: `calc(${pos(hi)} - ${pos(lo)})` }} />
            <div className="absolute top-2 h-4 w-0.5 bg-emerald-300" style={{ left: pos(mid) }} title="Fair P/E" />
            <div className="absolute top-0 -translate-x-1/2 flex flex-col items-center" style={{ left: pos(cur) }}>
              <div className="w-3 h-3 rotate-45" style={{ background: vc }} />
            </div>
          </div>
          <div className="flex justify-between text-[10px] text-slate-500 tabular-nums">
            <span>fair P/E range {lo.toFixed(1)}–{hi.toFixed(1)} (mid {mid.toFixed(1)})</span>
            <span style={{ color: vc }}>today {cur.toFixed(1)}</span>
          </div>
        </div>
      )}

      {a.etfFairPrice != null && a.etf.price != null && (
        <div className="grid grid-cols-2 gap-2 mt-4">
          <div className="rounded-lg bg-white/4 px-2.5 py-2">
            <div className="text-[10px] text-slate-500 uppercase tracking-wide">{a.etf.symbol} price</div>
            <div className="text-sm font-semibold tabular-nums">${fmt(a.etf.price)}</div>
          </div>
          <div className="rounded-lg bg-white/4 px-2.5 py-2">
            <div className="text-[10px] text-slate-500 uppercase tracking-wide">Fair-value equivalent</div>
            <div className="text-sm font-semibold tabular-nums" style={{ color: vc }}>${fmt(a.etfFairPrice)}</div>
          </div>
        </div>
      )}

      <div className="mt-4">
        <div className="text-[11px] text-slate-400 font-semibold mb-1.5">Why</div>
        <ul className="space-y-1.5">
          {a.reasons.map((r, i) => (
            <li key={i} className="flex gap-2 text-xs text-slate-300 leading-relaxed"><span className="text-sky-400 shrink-0">•</span><span>{r}</span></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function PeHistory({ a }: { a: SectorAnalysis }) {
  const pts = a.history.slice(-10);
  const bars = [...pts.map((h) => ({ label: String(h.year).slice(2), pe: h.pe, now: false })), { label: "Now", pe: a.current?.pe ?? null, now: true }];
  const max = Math.max(...bars.map((b) => b.pe ?? 0), a.stats.medianPE ?? 0) * 1.1 || 1;
  const H = 110;
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold mb-1">📈 P/E history (10 years)</h3>
      <div className="text-[11px] text-slate-500 mb-3">Year-end market value ÷ that year&rsquo;s earnings. Dashed line = 10-yr median.</div>
      <div className="relative" style={{ height: H + 16 }}>
        {a.stats.medianPE != null && (
          <div className="absolute left-0 right-0 border-t border-dashed border-sky-400/60" style={{ top: H - (a.stats.medianPE / max) * H }}>
            <span className="absolute right-0 -top-4 text-[10px] text-sky-300">median {a.stats.medianPE}</span>
          </div>
        )}
        <div className="absolute inset-x-0 top-0 flex items-end gap-1" style={{ height: H }}>
          {bars.map((b, i) => (
            <div key={i} className="flex-1 flex flex-col items-center justify-end h-full" title={b.pe != null ? `P/E ${b.pe}` : "loss year / no data"}>
              {b.pe != null ? (
                <div className={`w-full rounded-t ${b.now ? "bg-amber-400/80" : "bg-white/20"}`} style={{ height: `${(b.pe / max) * 100}%` }} />
              ) : (
                <div className="text-[9px] text-slate-600">n/a</div>
              )}
            </div>
          ))}
        </div>
        <div className="absolute inset-x-0 flex gap-1" style={{ top: H + 2 }}>
          {bars.map((b, i) => <div key={i} className={`flex-1 text-center text-[9px] ${b.now ? "text-amber-300" : "text-slate-500"}`}>{b.label}</div>)}
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2 mt-3 text-center">
        {[
          ["Median", a.stats.medianPE],
          ["Average", a.stats.avgPE],
          ["Low", a.stats.minPE],
          ["High", a.stats.maxPE],
        ].map(([l, v]) => (
          <div key={l as string} className="rounded-lg bg-white/4 py-1.5">
            <div className="text-[10px] text-slate-500">{l}</div>
            <div className="text-sm font-semibold tabular-nums">{fmt(v as number | null, 1)}</div>
          </div>
        ))}
      </div>
      {a.stats.pePercentile != null && a.current && (
        <p className="text-[11px] text-slate-400 mt-2">
          Today&rsquo;s P/E of {a.current.pe} is higher than {Math.round(a.stats.pePercentile * 100)}% of the last {a.stats.peYears} year-ends.
        </p>
      )}
    </div>
  );
}

function EarningsCard({ a }: { a: SectorAnalysis }) {
  const fe = a.fairEarnings;
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold mb-3">💵 Earnings &amp; growth</h3>
      <div className="grid grid-cols-3 gap-2 text-center mb-3">
        {[
          ["Trend growth", a.stats.trendGrowth, "/yr"],
          ["10-yr CAGR", a.stats.cagr10, "/yr"],
          ["Trailing 12m", a.stats.ttmGrowth, " YoY"],
        ].map(([l, v, s]) => (
          <div key={l as string} className="rounded-lg bg-white/4 py-1.5">
            <div className="text-[10px] text-slate-500">{l}</div>
            <div className="text-sm font-semibold tabular-nums">{pctS(v as number | null, 1, true)}<span className="text-[10px] text-slate-500">{v != null ? s : ""}</span></div>
          </div>
        ))}
      </div>
      <table className="w-full text-[11px] tabular-nums">
        <thead>
          <tr className="text-slate-500"><th className="text-left font-medium py-1">Year</th><th className="text-right font-medium">Earnings</th><th className="text-right font-medium">YoY*</th><th className="text-right font-medium">P/E</th></tr>
        </thead>
        <tbody>
          {a.history.slice(-10).map((h) => (
            <tr key={h.year} className="border-t border-white/5">
              <td className="py-1">{h.year}</td>
              <td className="text-right">{bigUSD(h.earnings)}</td>
              <td className="text-right" style={{ color: h.growth == null ? "#9aa7b8" : h.growth >= 0 ? "#34d399" : "#f87171" }}>{pctS(h.growth, 0, true)}</td>
              <td className="text-right">{fmt(h.pe, 1)}</td>
            </tr>
          ))}
          {a.current && (
            <tr className="border-t border-white/10 text-amber-200">
              <td className="py-1">TTM</td><td className="text-right">{bigUSD(a.current.earningsTTM)}</td>
              <td className="text-right">{pctS(a.stats.ttmGrowth, 0, true)}</td><td className="text-right">{fmt(a.current.pe, 1)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="text-[10px] text-slate-600 mt-1">*YoY compares the same companies in both years, so index joiners and leavers don&rsquo;t distort growth.</p>

      {fe && (
        <div className="mt-3 pt-3 border-t border-white/8">
          <div className="text-[11px] text-slate-400 font-semibold mb-2">Computed fair (normalized) earnings</div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[["Trailing 12m", fe.ttm], ["10-yr trend", fe.trend], ["Fair earnings", fe.normalized]].map(([l, v], i) => (
              <div key={l as string} className={`rounded-lg py-1.5 ${i === 2 ? "bg-sky-500/15" : "bg-white/4"}`}>
                <div className="text-[10px] text-slate-500">{l}</div>
                <div className={`text-sm font-semibold tabular-nums ${i === 2 ? "text-sky-300" : ""}`}>{bigUSD(v as number | null)}</div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-400 mt-2 leading-relaxed">{fe.rule}</p>
        </div>
      )}
    </div>
  );
}

function FairValueCard({ a }: { a: SectorAnalysis }) {
  const fv = a.fairValue;
  if (!fv) return null;
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold mb-1">⚖️ Fair value of the index</h3>
      <div className="text-[11px] text-slate-500 mb-3">
        Three independent methods applied to fair earnings; the median is the estimate. Discount rate {pctS(a.rates.discountRate)} = 10-yr Treasury {pctS(a.rates.treasury10y, 2)} + {pctS(a.rates.erp)} equity premium.
      </div>
      <div className="space-y-2">
        {a.methods.map((m) => (
          <div key={m.key} className="rounded-lg bg-white/4 px-3 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">{m.label}</span>
              <span className="tabular-nums"><span className="text-slate-400">P/E {m.impliedPE}</span> · {bigUSD(m.value)}</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5 leading-relaxed">{m.detail}</div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 mt-3 text-center">
        {[["Low", fv.low], ["Fair value", fv.mid], ["High", fv.high]].map(([l, v], i) => (
          <div key={l as string} className={`rounded-lg py-1.5 ${i === 1 ? "bg-sky-500/15" : "bg-white/4"}`}>
            <div className="text-[10px] text-slate-500">{l}</div>
            <div className={`text-sm font-semibold tabular-nums ${i === 1 ? "text-sky-300" : ""}`}>{bigUSD(v as number)}</div>
          </div>
        ))}
      </div>
      {a.current && (
        <p className="text-[11px] text-slate-400 mt-2">
          Combined market value today: <span className="text-slate-200 font-semibold">{bigUSD(a.current.marketCap)}</span> → price ÷ fair value ={" "}
          <span className="font-semibold" style={{ color: verdictColor[a.verdictKey] }}>{a.priceToValue?.toFixed(2)}</span>.
        </p>
      )}
    </div>
  );
}

function QualityCard({ a }: { a: SectorAnalysis }) {
  const q = a.quality;
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold">🏰 Business quality</h3>
        <span className="inline-grid place-items-center w-7 h-7 rounded-md font-bold text-sm" style={{ background: `${gradeColor[q.grade]}1a`, color: gradeColor[q.grade] }}>{q.grade}</span>
      </div>
      <ul className="space-y-1.5">
        {q.checks.map((c) => (
          <li key={c.label} className="flex gap-2 text-xs">
            <span style={{ color: checkColor[c.status] }}>{c.status === "pass" ? "✓" : c.status === "partial" ? "~" : "✗"}</span>
            <span><span className="text-slate-200">{c.label}</span> <span className="text-slate-500">— {c.detail}</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EtfCard({ a }: { a: SectorAnalysis }) {
  const row = (e: EtfInfo) => (
    <tr key={e.symbol} className="border-t border-white/5">
      <td className="py-1.5">
        <span className="font-semibold">{e.symbol}</span>
        {e.recommended && <span className="ml-1.5 text-[9px] px-1 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">PICK</span>}
      </td>
      <td className="text-right">{e.expenseRatio != null ? `${e.expenseRatio}%` : "—"}</td>
      <td className="text-right">{bigUSD(e.aum)}</td>
      <td className="text-right">{bigUSD(e.dollarVolume)}</td>
    </tr>
  );
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold mb-1">🧺 How to own it</h3>
      <div className="text-[11px] text-slate-500 mb-2">Recommended: the lowest-cost fund with deep liquidity.</div>
      <table className="w-full text-[11px] tabular-nums">
        <thead><tr className="text-slate-500"><th className="text-left font-medium">ETF</th><th className="text-right font-medium">Fee</th><th className="text-right font-medium">Assets</th><th className="text-right font-medium">Traded/day</th></tr></thead>
        <tbody>{[a.etf, ...a.alternatives].map(row)}</tbody>
      </table>
    </div>
  );
}
