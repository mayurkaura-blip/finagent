import { useEffect, useRef, useState } from "react";
import { api, streamChat, type BacktestResult, type CountryCard, type FundAnalysis, type EtfInfo, type MarketList, type SectorAnalysis, type SectorSummary, type VerdictKey } from "../lib/api";
import { bigUSD, checkColor, fmt, gradeColor } from "../lib/format";
import { Bubble } from "./ChatPanel";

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
const SYM: Record<string, string> = { USD: "$", INR: "₹", JPY: "¥", CNY: "¥", HKD: "HK$", KRW: "₩", TWD: "NT$", CAD: "C$", AUD: "A$" };
const sub: Record<string, string> = { USD: "¢", INR: " paise" };
// "72¢ per $1" / "86 paise per ₹1" / "$1.24 per $1"
const perUnit = (pv: number | null, ccy = "USD") =>
  pv == null ? "—" : pv < 1 && sub[ccy] ? `${Math.round(pv * 100)}${sub[ccy]}` : `${SYM[ccy] ?? ""}${pv.toFixed(2)}`;
const unitOf = (ccy = "USD") => `${SYM[ccy] ?? ""}1`;
// Values are aggregate dollars (US bottom-up) or index points (top-down).
const val = (a: SectorAnalysis, v: number | null | undefined) =>
  v == null || !isFinite(v) ? "—" : a.unit === "index" ? (Math.abs(v) < 100 ? v.toFixed(1) : Math.round(v).toLocaleString(a.currency === "INR" ? "en-IN" : "en-US")) : bigUSD(v);
const ccyAmt = (v: number | null | undefined, ccy = "USD") => {
  if (v == null || !isFinite(v)) return "—";
  if (ccy === "INR") return v >= 1e7 ? `₹${(v / 1e7).toFixed(0)} Cr` : `₹${fmt(v)}`;
  if (ccy === "USD") return bigUSD(v);
  const s = SYM[ccy] ?? "";
  return v >= 1e12 ? `${s}${(v / 1e12).toFixed(1)}T` : v >= 1e9 ? `${s}${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${s}${(v / 1e6).toFixed(0)}M` : `${s}${fmt(v)}`;
};

// "Indexes" tab: world overview → country → every index & sector in that
// country, with the full Buffett-style breakdown of the selected one on the right.
export default function MarketView() {
  const [country, setCountry] = useState<string | null>(null);
  return country ? <CountryView code={country} onBack={() => setCountry(null)} /> : <WorldView onOpen={setCountry} />;
}

// ---------------------------------------------------------------- world overview
function WorldView({ onOpen }: { onOpen: (code: string) => void }) {
  const [data, setData] = useState<{ countries: CountryCard[]; running: boolean; progress: number; total: number } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      api.markets()
        .then((r) => {
          if (!live) return;
          setData(r);
          if (r.countries.some((c) => c.status === "building")) timer = setTimeout(load, 8000);
        })
        .catch((e) => live && setError(String(e.message || e)));
    load();
    return () => { live = false; clearTimeout(timer); };
  }, []);

  return (
    <main className="flex-1 min-w-0 overflow-y-auto">
      <div className="max-w-6xl mx-auto p-4 sm:p-6 fade-up">
        <h1 className="text-xl font-bold flex items-center gap-2">🌍 World Index Value</h1>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">
          Every major market valued the way Warren Buffett would value a business: 10 years of P/E history, earnings growth, normalized
          &ldquo;fair&rdquo; earnings and three fair-value methods using each country&rsquo;s own bond yields. Pick a country to see all of its indexes and sectors.
        </p>
        {error && <div className="card p-4 mt-4 text-sm text-rose-400">Couldn&rsquo;t load: {error}</div>}
        {!data && !error && <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-40 bg-white/5 rounded-xl animate-pulse" />)}</div>}
        {data?.running && (
          <div className="text-[11px] text-sky-300 mt-3">Data refresh in progress ({data.progress}/{data.total || "…"} steps) — values update automatically.</div>
        )}
        {data && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
            {data.countries.map((c) => <CountryTile key={c.code} c={c} onOpen={onOpen} />)}
          </div>
        )}
        <BacktestCard />
        <p className="text-[10px] text-slate-600 mt-4 leading-relaxed">
          US: bottom-up from SEC filings of every member (12 yrs). India, China, Japan and South Korea: each index provider&rsquo;s official P/E history
          (NSE, CSI, Nikkei, KRX). Hong Kong, Taiwan, Canada and Australia: World PE Ratio&rsquo;s monthly P/E for the MSCI country index (via iShares ETFs, in USD).
          Every valuation is cross-checked against World PE Ratio, Yahoo Finance and Prof. Damodaran&rsquo;s implied equity risk premium. Bond yields: FRED. Educational only — not financial advice.
        </p>
      </div>
    </main>
  );
}

// How accurate has the method been? Replays past year-end calls and compares
// them with what each index did next (no look-ahead).
function BacktestCard() {
  const [bt, setBt] = useState<BacktestResult | null>(null);
  const [h, setH] = useState<"r3" | "r5">("r3");
  const [open, setOpen] = useState(false);
  useEffect(() => { api.backtest().then(setBt).catch(() => {}); }, []);
  if (!bt?.calls) return null;
  const x = bt.horizons[h];
  const maxAbs = Math.max(...x.buckets.map((b) => Math.abs(b.mean ?? 0)), 0.01);
  const col = ["#34d399", "#a3e635", "#fbbf24", "#fb923c", "#f87171"];
  return (
    <div className="card p-4 mt-5">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-1">
        <h3 className="text-sm font-semibold">🔬 How accurate is this? — backtest</h3>
        <div className="flex gap-1 bg-white/5 rounded-lg p-0.5">
          {(["r3", "r5"] as const).map((k) => (
            <button key={k} onClick={() => setH(k)} className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${h === k ? "bg-white/10 text-white" : "text-slate-400"}`}>
              next {k === "r3" ? "3" : "5"} yrs
            </button>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-slate-500 mb-3">
        The same engine was re-run as of every year-end {bt.years[0]}–{bt.years[1]} using only data available then: {bt.calls} calls on {bt.indexes} indexes in {bt.markets.length} markets.
      </p>
      <ul className="space-y-1.5 mb-3">
        {bt.conclusions.map((c, i) => <li key={i} className="flex gap-2 text-xs text-slate-300 leading-relaxed"><span className="text-sky-400 shrink-0">•</span><span>{c}</span></li>)}
      </ul>
      <div className="text-[11px] text-slate-400 font-semibold mb-1">Average annual price return over the next {h === "r3" ? "3" : "5"} years, by verdict at the time</div>
      <div className="space-y-1">
        {x.buckets.map((b, i) => (
          <div key={b.label} className="flex items-center gap-2 text-[11px]">
            <span className="w-40 shrink-0 text-slate-400">{b.label} <span className="text-slate-600">(n={b.n})</span></span>
            <div className="flex-1 h-3 bg-white/5 rounded relative">
              {b.mean != null && <div className="h-3 rounded" style={{ width: `${(Math.abs(b.mean) / maxAbs) * 100}%`, background: col[i], opacity: b.mean < 0 ? 0.5 : 1 }} />}
            </div>
            <span className="w-14 text-right tabular-nums">{pctS(b.mean, 1, true)}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 mt-3 text-center">
        <Stat label="Timing edge (same index)" value={`${pctS(x.timingSpread, 1, true)}/yr`} />
        <Stat label="Sector ranking (in-country)" value={`ρ ${fmt(x.withinIC, 2)}`} />
        <Stat label="Country ranking (pooled)" value={`ρ ${fmt(x.rankIC, 2)}`} />
      </div>
      <button onClick={() => setOpen(!open)} className="text-[11px] text-sky-400 hover:underline mt-3">{open ? "Hide" : "Show"} details & caveats</button>
      {open && (
        <div className="mt-2 space-y-2">
          <table className="w-full text-[11px] tabular-nums">
            <thead><tr className="text-slate-500"><th className="text-left font-medium">Market</th><th className="text-right font-medium">Calls</th><th className="text-right font-medium">Rank ρ (5y)</th><th className="text-right font-medium">Cheap − expensive (5y)</th></tr></thead>
            <tbody>{bt.byMarket.map((m) => (
              <tr key={m.market} className="border-t border-white/5"><td className="py-1">{m.market}</td><td className="text-right">{m.calls}</td><td className="text-right">{fmt(m.rankIC5, 2)}</td><td className="text-right">{pctS(m.spread5, 1, true)}</td></tr>
            ))}</tbody>
          </table>
          <ul className="space-y-1">{bt.caveats.map((c, i) => <li key={i} className="text-[10px] text-slate-500 leading-relaxed">• {c}</li>)}</ul>
          <p className="text-[10px] text-slate-600">ρ = Spearman rank correlation between cheapness (price ÷ fair value) and later returns: +1 perfect, 0 no skill, −1 backwards.</p>
        </div>
      )}
    </div>
  );
}

function CountryTile({ c, onOpen }: { c: CountryCard; onOpen: (code: string) => void }) {
  const h = c.headline;
  const vc = h ? verdictColor[h.verdictKey] : "#9aa7b8";
  const soon = c.status === "soon";
  return (
    <button
      disabled={soon}
      onClick={() => onOpen(c.code)}
      className={`card p-4 text-left transition ${soon ? "opacity-50 cursor-not-allowed" : "hover:bg-white/5"}`}
      style={h ? { borderColor: `${vc}40` } : undefined}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-2xl">{c.flag}</span>
          <div>
            <div className="font-bold">{c.name}</div>
            <div className="text-[10px] text-slate-500">{soon ? "Coming next" : `${c.count} indexes & sectors`}</div>
          </div>
        </div>
        {c.y10 != null && <div className="text-right"><div className="text-[9px] text-slate-500 uppercase">10-yr bond</div><div className="text-xs font-semibold">{pctS(c.y10, 2)}</div></div>}
      </div>
      {c.status === "building" && <div className="mt-4 text-xs text-sky-300 blink">Building the 10-year dataset…</div>}
      {h && (
        <>
          <div className="mt-3 text-[11px] text-slate-400">{h.name}</div>
          <div className="flex items-end gap-2">
            <div className="text-2xl font-black tabular-nums" style={{ color: vc }}>{perUnit(h.priceToValue, c.currency)}</div>
            <div className="text-[11px] text-slate-400 pb-1">per {unitOf(c.currency)} of value</div>
          </div>
          <div className="flex items-center justify-between mt-1">
            <span className="chip" style={{ background: `${vc}1a`, color: vc }}>{h.verdict}</span>
            <span className="text-[11px] text-slate-400">P/E {fmt(h.pe, 1)} · median {fmt(h.medianPE, 1)}</span>
          </div>
          {c.cheapest && (
            <div className="text-[11px] text-slate-400 mt-2 pt-2 border-t border-white/8">
              Cheapest: <span className="text-slate-200 font-semibold">{c.cheapest.name}</span>{" "}
              <span style={{ color: verdictColor[c.cheapest.verdictKey] }}>{perUnit(c.cheapest.priceToValue, c.currency)}</span>
              {c.buyZone > 0 && <span className="ml-1 text-emerald-300">· {c.buyZone} in buy zone</span>}
            </div>
          )}
        </>
      )}
      {soon && <div className="mt-3 text-[11px] text-slate-500">{c.source}</div>}
    </button>
  );
}

// ---------------------------------------------------------------- country drill-down
function CountryView({ code, onBack }: { code: string; onBack: () => void }) {
  const [list, setList] = useState<MarketList | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<SectorAnalysis | FundAnalysis | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      api.market(code)
        .then((r) => {
          if (!live) return;
          setList(r);
          const headline = r.rows.find((x) => x.id === r.country.headline) ?? r.rows.find((x) => x.kind === "broad") ?? r.rows[0];
          setSelected((s) => s ?? headline?.id ?? null);
          if (r.status === "building") timer = setTimeout(load, 6000);
        })
        .catch((e) => live && setError(String(e.message || e)));
    load();
    return () => { live = false; clearTimeout(timer); };
  }, [code]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    setDetailLoading(true);
    api.marketIndex(code, selected)
      .then((d) => live && setDetail(d))
      .catch(() => live && setDetail(null))
      .finally(() => live && setDetailLoading(false));
    return () => { live = false; };
  }, [code, selected]);

  const rows = list?.rows ?? [];
  const broad = rows.filter((r) => r.kind === "broad");
  const sectors = rows.filter((r) => r.kind === "sector");
  const funds = rows.filter((r) => r.kind === "fund");
  const titles = list?.country.tables ?? { broad: "Broad market indexes", sector: "Sectors" };
  const ccy = list?.country.currency ?? "USD";
  const benchmark = rows.find((r) => r.id === list?.country.headline) ?? broad[0];

  return (
    <div className="flex flex-col lg:flex-row flex-1 min-h-0 min-w-0 overflow-y-auto lg:overflow-hidden">
      <main className="lg:flex-1 min-w-0 lg:overflow-y-auto lg:border-r border-white/8">
        <div className="max-w-5xl mx-auto p-4 sm:p-6 fade-up">
          <button onClick={onBack} className="text-xs text-sky-400 hover:underline mb-2">← All countries</button>
          <h1 className="text-xl font-bold flex items-center gap-2">{list?.country.flag} {list?.country.name ?? code} — Index &amp; Sector Value</h1>
          {list && <p className="text-xs text-slate-500 mt-1">Method: {list.country.source}. Select a row for the full breakdown.</p>}

          {error && <div className="card p-4 mt-4 text-sm text-rose-400">Couldn&rsquo;t load: {error}</div>}
          {list?.status === "building" && (
            <div className="card p-4 mt-4">
              <div className="text-sm font-semibold mb-1">Building the 10-year dataset…</div>
              <p className="text-xs text-slate-400 mb-3">First run only; it refreshes weekly after that.</p>
              <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                <div className="h-full bg-sky-400 transition-all" style={{ width: `${list.total ? ((list.progress ?? 0) / list.total) * 100 : 3}%` }} />
              </div>
            </div>
          )}
          {!list && !error && <div className="space-y-2 mt-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-12 bg-white/5 rounded-lg animate-pulse" />)}</div>}

          {rows.length > 0 && (
            <>
              {benchmark && <Baseline s={benchmark} ccy={ccy} />}
              <Cheapest rows={rows} ccy={ccy} onSelect={setSelected} />
              <IndexTable title={titles.broad} rows={broad} ccy={ccy} selected={selected} onSelect={setSelected} />
              <IndexTable title={titles.sector} rows={sectors} ccy={ccy} selected={selected} onSelect={setSelected} />
              {funds.length > 0 && (
                <>
                  <IndexTable title="All-in-one portfolio ETFs (TSX-listed, valued through their holdings)" rows={funds} ccy={ccy} selected={selected} onSelect={setSelected} />
                  <p className="text-[10px] text-slate-500 mt-1">One-ticket portfolios popular with Canadian investors (TFSA/RRSP). Each underlying fund is valued with the index engine and combined by weight.</p>
                </>
              )}
              {list && <MarketChat code={code} countryName={list.country.name} selected={rows.find((r) => r.id === selected) ?? null} benchmark={benchmark?.name ?? null} />}
              <p className="text-[10px] text-slate-600 mt-3 leading-relaxed">
                Ranked from cheapest to most expensive versus estimated fair value.{" "}
                {code === "US"
                  ? "Current earnings & quality: SEC EDGAR filings of each index’s current members; historical P/E & earnings trend: index-level data from World PE Ratio (actual past members, no survivorship bias), rescaled to our earnings basis; prices: Yahoo Finance; holdings: State Street SPDR files."
                  : `Valuation history: ${list?.country.source ?? "official index P/E"} — taken at each year-end.`}{" "}
                Bond yields: FRED. Educational only — not financial advice.
              </p>
            </>
          )}
        </div>
      </main>

      <section className="w-full lg:w-[440px] shrink-0 lg:overflow-y-auto p-4 space-y-4">
        {detailLoading && !detail ? (
          <div className="card p-5 h-64 animate-pulse" />
        ) : detail ? (
          (detail as FundAnalysis).kind === "fund" ? <FundDetail f={detail as FundAnalysis} /> : <IndexDetail a={detail as SectorAnalysis} />
        ) : (
          <div className="card p-6 text-center text-sm text-slate-400">Select an index to see its valuation.</div>
        )}
      </section>
    </div>
  );
}

// Chat scoped to the country on screen: the agent is grounded on every index in
// this country plus the full breakdown of the selected one.
function MarketChat({ code, countryName, selected, benchmark }: { code: string; countryName: string; selected: SectorSummary | null; benchmark: string | null }) {
  const [messages, setMessages] = useState<{ role: string; content: string }[]>([]);
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const [convId, setConvId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setMessages([]); setConvId(null); }, [code]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest" }); }, [messages, streaming]);

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    setInput("");
    setBusy(true);
    setMessages((m) => [...m, { role: "user", content: q }]);
    setStreaming("");
    try {
      const id = await streamChat({ conversationId: convId ?? undefined, message: q, market: { country: code, id: selected?.id } }, (full) => setStreaming(full));
      setStreaming((final) => {
        setMessages((m) => [...m, { role: "assistant", content: final || "(no answer)" }]);
        return "";
      });
      if (id) setConvId(id);
    } catch {
      setMessages((m) => [...m, { role: "assistant", content: "Sorry — couldn't reach the agent. Please try again." }]);
      setStreaming("");
    } finally {
      setBusy(false);
    }
  };

  const sel = selected?.name;
  const prompts = [
    `Which ${countryName} index or sector is the best value right now, and why?`,
    sel ? `Would Warren Buffett buy ${sel} today?` : null,
    sel && benchmark && sel !== benchmark ? `Compare ${sel} with the ${benchmark}.` : null,
    sel ? `What are the biggest risks in ${sel}'s valuation?` : null,
    `Explain these valuations simply for a long-term investor.`,
  ].filter((p): p is string => !!p);

  return (
    <div className="card p-4 mt-5">
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-sm font-semibold">💬 Ask about {countryName}</h3>
        {sel && <span className="text-[10px] text-slate-500">focused on {sel}</span>}
      </div>
      <p className="text-[11px] text-slate-500 mb-3">Answers use the valuation data on this page — every index here plus the full breakdown of the selected one.</p>
      {messages.length > 0 && (
        <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1 mb-3">
          {messages.map((m, i) => <Bubble key={i} role={m.role} content={m.content} />)}
          {busy && <Bubble role="assistant" content={streaming || "Thinking…"} streaming />}
          <div ref={endRef} />
        </div>
      )}
      {messages.length === 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {prompts.map((p) => (
            <button key={p} onClick={() => ask(p)} disabled={busy}
              className="text-[11px] px-2.5 py-1 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 transition text-left">
              {p}
            </button>
          ))}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="flex gap-2">
        <input value={input} onChange={(e) => setInput(e.target.value)} disabled={busy}
          placeholder={sel ? `Ask about ${sel} or any ${countryName} index…` : `Ask about ${countryName}'s indexes…`}
          className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-sky-400/50" />
        <button type="submit" disabled={busy || !input.trim()}
          className="px-3 rounded-lg bg-sky-500/80 hover:bg-sky-500 disabled:opacity-40 text-sm font-semibold">Ask</button>
      </form>
      <p className="text-[10px] text-slate-600 mt-2">Educational only — not financial advice.</p>
    </div>
  );
}

function IndexTable({ title, rows, ccy, selected, onSelect }: { title: string; rows: SectorSummary[]; ccy: string; selected: string | null; onSelect: (id: string) => void }) {
  if (!rows.length) return null;
  return (
    <div className="mt-5">
      <div className="text-xs text-slate-400 mb-2 font-semibold uppercase tracking-wide">{title}</div>
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm tabular-nums">
            <thead>
              <tr className="text-slate-400 bg-white/3">
                <th className="text-left font-medium px-3 py-2.5">Index</th>
                <th className="text-right font-medium px-2">P/E</th>
                <th className="text-right font-medium px-2 hidden md:table-cell">10-yr median</th>
                <th className="text-right font-medium px-2">Pay per {unitOf(ccy)}</th>
                <th className="text-left font-medium px-2">Verdict</th>
                <th className="text-center font-medium px-2 hidden sm:table-cell">Quality</th>
                <th className="text-right font-medium px-3 hidden md:table-cell">EPS growth</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const vc = verdictColor[r.verdictKey];
                return (
                  <tr key={r.id} onClick={() => onSelect(r.id)}
                    className={`border-t border-white/5 cursor-pointer transition ${selected === r.id ? "bg-sky-500/10" : "hover:bg-white/5"}`}>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold flex items-center gap-1.5">
                        {r.name}
                        {r.flags > 0 && <span title="Has a warning flag" className="text-amber-300 text-[10px]">⚠</span>}
                        {r.buyZone && <span className="text-[9px] px-1 rounded bg-emerald-500/20 text-emerald-300 font-bold">BUY ZONE</span>}
                        {r.xcheck && r.xcheck !== "unavailable" && <span title={`Expert cross-check: ${xStyle[r.xcheck].label}`} className={`text-[9px] px-1 rounded ${xStyle[r.xcheck].cls}`}>{xStyle[r.xcheck].icon}</span>}
                      </div>
                      <div className="text-[10px] text-slate-500">{r.etf !== "—" ? r.etf.replace(/\.NS$/, "") : "index fund only"}{r.expenseRatio != null ? ` · ${r.expenseRatio}% fee` : ""}</div>
                    </td>
                    <td className="text-right px-2">{fmt(r.pe, 1)}</td>
                    <td className="text-right px-2 hidden md:table-cell text-slate-400">{fmt(r.medianPE, 1)}</td>
                    <td className="text-right px-2 font-semibold" style={{ color: vc }}>{perUnit(r.priceToValue, ccy)}</td>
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
    </div>
  );
}

function Baseline({ s, ccy }: { s: SectorSummary; ccy: string }) {
  const vc = verdictColor[s.verdictKey];
  return (
    <div className="card p-3 mt-4 flex items-center gap-3 text-sm">
      <span className="text-lg">🧭</span>
      <div className="min-w-0">
        <div className="font-semibold">Market baseline — {s.name} is <span style={{ color: vc }}>{s.verdict.toLowerCase()}</span> ({perUnit(s.priceToValue, ccy)} per {unitOf(ccy)})</div>
        <div className="text-[11px] text-slate-400">Buffett&rsquo;s default is a low-cost fund on the broad market. A sector only earns a place if it is clearly cheaper than this with good quality.</div>
      </div>
    </div>
  );
}

function Cheapest({ rows, ccy, onSelect }: { rows: SectorSummary[]; ccy: string; onSelect: (id: string) => void }) {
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
              <div className="text-[10px] text-slate-500">{r.etf !== "—" ? r.etf.replace(/\.NS$/, "") : "index fund only"}</div>
              <div className="mt-2 text-lg font-bold" style={{ color: vc }}>{perUnit(r.priceToValue, ccy)} <span className="text-xs font-medium text-slate-400">per {unitOf(ccy)} of value</span></div>
              <div className="text-[11px]" style={{ color: vc }}>{r.verdict}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- all-in-one fund (look-through)
function FundDetail({ f }: { f: FundAnalysis }) {
  const lt = f.lookThrough;
  const vc = verdictColor[lt.verdictKey];
  const sleeveColor: Record<string, string> = { "US stocks": "#38bdf8", "Canadian stocks": "#f87171", "Developed ex-North America": "#a78bfa", "Emerging markets": "#fbbf24", Bonds: "#94a3b8", Other: "#64748b" };
  return (
    <>
      <div className="card p-5 fade-up" style={{ borderColor: `${vc}40` }}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-bold">{f.id} <span className="text-slate-400 font-medium">· {f.name}</span></h3>
            <div className="text-[11px] text-slate-500">{f.provider} · {f.mix}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{f.blurb}</div>
          </div>
          <span className="chip shrink-0 bg-amber-400/10 text-amber-300">look-through</span>
        </div>
        <div className="flex items-end gap-3 mt-4">
          <div className="text-4xl font-black tabular-nums" style={{ color: vc }}>{lt.fundPV != null ? `$${lt.fundPV.toFixed(2)}` : "—"}</div>
          <div className="pb-1">
            <div className="text-xs text-slate-400">paid per $1 of fair value</div>
            <span className="chip mt-0.5" style={{ background: `${vc}1a`, color: vc }}>{lt.verdict}</span>
          </div>
        </div>
        {lt.discount != null && <div className="text-sm mt-1" style={{ color: vc }}>{lt.discount >= 0 ? `${pctS(lt.discount, 0)} discount` : `${pctS(-lt.discount, 0)} premium`} to look-through fair value</div>}
        <div className="grid grid-cols-2 gap-2 mt-4">
          <Stat label={`${f.id} price`} value={f.price != null ? `C$${fmt(f.price)}` : "—"} />
          <Stat label="Fair-value equivalent" value={lt.fairPrice != null ? `C$${fmt(lt.fairPrice)}` : "—"} color={vc} />
          <Stat label="Look-through P/E" value={fmt(lt.pe, 1)} />
          <Stat label="Fee" value={f.expenseRatio != null ? `${f.expenseRatio.toFixed(2)}%` : "—"} />
          {f.bondWeight > 0.02 && <Stat label="Stock sleeve" value={lt.equityPV != null ? `$${lt.equityPV.toFixed(2)} per $1` : "—"} />}
          {f.bondWeight > 0.02 && <Stat label="Bond sleeve yield" value={f.bonds.yield != null ? pctS(f.bonds.yield, 1) : "—"} />}
        </div>
        <div className="mt-4">
          <div className="text-[11px] text-slate-400 font-semibold mb-1.5">Why</div>
          <ul className="space-y-1.5">{f.reasons.map((r, i) => <li key={i} className="flex gap-2 text-xs text-slate-300 leading-relaxed"><span className="text-sky-400 shrink-0">•</span><span>{r}</span></li>)}</ul>
        </div>
      </div>
      <div className="card p-4">
        <h3 className="text-sm font-semibold mb-1">🧩 What's inside</h3>
        <div className="text-[11px] text-slate-500 mb-2">Live holdings (as of {f.holdingsAsOf}), each mapped to a market FinAgent values.</div>
        <div className="flex h-3 rounded overflow-hidden mb-3">
          {f.components.map((c) => <div key={c.symbol} title={`${c.symbol} ${pctS(c.weight, 1)}`} style={{ width: `${c.weight * 100}%`, background: sleeveColor[c.sleeve] ?? "#64748b" }} />)}
        </div>
        <table className="w-full text-[11px] tabular-nums">
          <thead><tr className="text-slate-500"><th className="text-left font-medium py-1">Fund</th><th className="text-right font-medium">Weight</th><th className="text-right font-medium">P/E</th><th className="text-right font-medium">Pay per $1</th></tr></thead>
          <tbody>
            {f.components.map((c) => (
              <tr key={c.symbol} className="border-t border-white/5 align-top">
                <td className="py-1">
                  <div className="font-semibold flex items-center gap-1.5"><span className="w-2 h-2 rounded-full inline-block" style={{ background: sleeveColor[c.sleeve] ?? "#64748b" }} />{c.symbol}</div>
                  <div className="text-[10px] text-slate-500">{c.sleeve} → {c.mapsTo}</div>
                </td>
                <td className="text-right">{pctS(c.weight, 1)}</td>
                <td className="text-right">{fmt(c.pe, 1)}</td>
                <td className="text-right" style={{ color: c.pv != null ? verdictColor[c.verdictKey] : "#9aa7b8" }}>{c.pv != null ? `$${c.pv.toFixed(2)}` : c.yield != null ? `yield ${pctS(c.yield, 1)}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card p-4 space-y-2">
        {f.flags.map((x, i) => (
          <div key={i} className={`text-xs leading-relaxed flex gap-2 ${x.level === "warn" ? "text-amber-300" : "text-slate-400"}`}><span>{x.level === "warn" ? "⚠" : "ℹ"}</span><span>{x.text}</span></div>
        ))}
      </div>
      <p className="text-[10px] text-slate-600 leading-relaxed px-1">{f.disclaimer}</p>
    </>
  );
}

// ---------------------------------------------------------------- right pane
function IndexDetail({ a }: { a: SectorAnalysis }) {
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
      <CrossCheckCard a={a} />
      <TrackRecordCard a={a} />
      <EtfCard a={a} />
      <p className="text-[10px] text-slate-600 leading-relaxed px-1">
        {a.method ? `${a.method}. ` : ""}
        {a.unit === "aggregate"
          ? `${a.constituents} companies · ${Math.round(a.coverage * 100)}% of index weight with usable data · holdings as of ${a.holdingsAsOf} · fundamentals through ${a.dataAsOf.fundamentalsThrough} + trailing 12 months. ${a.anchor?.source === "world-pe" ? "Historical P/E and earnings trend use index-level data (actual past members) to avoid survivorship bias. " : "History uses today's members (survivorship bias). "}`
          : `Index data as of ${a.dataAsOf.prices}. `}
        {a.disclaimer}
      </p>
    </>
  );
}

function VerdictCard({ a, vc }: { a: SectorAnalysis; vc: string }) {
  const fv = a.fairValue;
  const ccy = a.currency ?? "USD";
  const e = a.current?.earningsTTM;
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
        <div className="text-4xl font-black tabular-nums" style={{ color: vc }}>{perUnit(a.priceToValue, ccy)}</div>
        <div className="pb-1">
          <div className="text-xs text-slate-400">paid per {unitOf(ccy)} of fair value</div>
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

      <div className="grid grid-cols-2 gap-2 mt-4">
        {a.unit === "index" && a.indexLevel != null && (
          <>
            <Stat label="Index level" value={val(a, a.indexLevel)} />
            <Stat label="Fair index level" value={val(a, a.fairIndexLevel)} color={vc} />
          </>
        )}
        {a.etfFairPrice != null && a.etf.price != null && (
          <>
            <Stat label={`${a.etf.symbol.replace(/\.NS$/, "")} price`} value={`${SYM[a.etf.currency ?? ccy] ?? ""}${fmt(a.etf.price)}`} />
            <Stat label="Fair-value equivalent" value={`${SYM[a.etf.currency ?? ccy] ?? ""}${fmt(a.etfFairPrice)}`} color={vc} />
          </>
        )}
      </div>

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

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="rounded-lg bg-white/4 px-2.5 py-2">
      <div className="text-[10px] text-slate-500 uppercase tracking-wide">{label}</div>
      <div className="text-sm font-semibold tabular-nums" style={color ? { color } : undefined}>{value}</div>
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
      <div className="text-[11px] text-slate-500 mb-3">
        {a.unit === "index" ? "Official index P/E at each year-end." : a.anchor?.source === "world-pe"
          ? `The index's actual year-end P/E (World PE Ratio, real historical members), rescaled ×${a.anchor.scale} to our earnings basis. A company-by-company back-cast would give a median of ${a.anchor.bottomUpMedian}, inflated by survivorship bias.`
          : "Year-end market value ÷ that year’s earnings."} Dashed line = 10-yr median.
      </div>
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
  const isIdx = a.unit === "index";
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold mb-3">💵 Earnings &amp; growth</h3>
      <div className="grid grid-cols-3 gap-2 text-center mb-3">
        {[
          ["Trend growth", a.stats.trendGrowth, "/yr"],
          ["10-yr CAGR", a.stats.cagr10, "/yr"],
          [isIdx ? "Since year-end" : "Trailing 12m", a.stats.ttmGrowth, isIdx ? "" : " YoY"],
        ].map(([l, v, s]) => (
          <div key={l as string} className="rounded-lg bg-white/4 py-1.5">
            <div className="text-[10px] text-slate-500">{l}</div>
            <div className="text-sm font-semibold tabular-nums">{pctS(v as number | null, 1, true)}<span className="text-[10px] text-slate-500">{v != null ? s : ""}</span></div>
          </div>
        ))}
      </div>
      <table className="w-full text-[11px] tabular-nums">
        <thead>
          <tr className="text-slate-500"><th className="text-left font-medium py-1">Year</th><th className="text-right font-medium">{isIdx ? "EPS (index pts)" : "Earnings"}</th><th className="text-right font-medium">YoY{isIdx ? "" : "*"}</th><th className="text-right font-medium">P/E</th></tr>
        </thead>
        <tbody>
          {a.history.slice(-10).map((h) => (
            <tr key={h.year} className="border-t border-white/5">
              <td className="py-1">{h.year}</td>
              <td className="text-right">{val(a, h.earnings)}</td>
              <td className="text-right" style={{ color: h.growth == null ? "#9aa7b8" : h.growth >= 0 ? "#34d399" : "#f87171" }}>{pctS(h.growth, 0, true)}</td>
              <td className="text-right">{fmt(h.pe, 1)}</td>
            </tr>
          ))}
          {a.current && (
            <tr className="border-t border-white/10 text-amber-200">
              <td className="py-1">{isIdx ? "Now" : "TTM"}</td><td className="text-right">{val(a, a.current.earningsTTM)}</td>
              <td className="text-right">{pctS(a.stats.ttmGrowth, 0, true)}</td><td className="text-right">{fmt(a.current.pe, 1)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="text-[10px] text-slate-600 mt-1">
        {isIdx
          ? "Index EPS = index level ÷ official P/E: the earnings attributable to one unit of the index."
          : "*YoY compares the same companies in both years, so index joiners and leavers don’t distort growth."}
      </p>

      {fe && (
        <div className="mt-3 pt-3 border-t border-white/8">
          <div className="text-[11px] text-slate-400 font-semibold mb-2">Computed fair (normalized) earnings</div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[[isIdx ? "Today" : "Trailing 12m", fe.ttm], ["10-yr trend", fe.trend], ["Fair earnings", fe.normalized]].map(([l, v], i) => (
              <div key={l as string} className={`rounded-lg py-1.5 ${i === 2 ? "bg-sky-500/15" : "bg-white/4"}`}>
                <div className="text-[10px] text-slate-500">{l}</div>
                <div className={`text-sm font-semibold tabular-nums ${i === 2 ? "text-sky-300" : ""}`}>{val(a, v as number | null)}</div>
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
  const isIdx = a.unit === "index";
  const bond = a.bondLabel ?? "10-yr Treasury";
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold mb-1">⚖️ Fair value of the index</h3>
      <div className="text-[11px] text-slate-500 mb-3">
        {a.methods.length === 3 ? "Three" : a.methods.length === 4 ? "Four" : a.methods.length} independent methods; the median is the estimate{isIdx ? " (in index points)" : ""}. Discount rate {pctS(a.rates.discountRate)} = {bond} {pctS(a.rates.treasury10y, 2)} + {pctS(a.rates.erp)} equity premium.
      </div>
      <div className="space-y-2">
        {a.methods.map((m) => (
          <div key={m.key} className="rounded-lg bg-white/4 px-3 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">{m.label}</span>
              <span className="tabular-nums"><span className="text-slate-400">P/E {m.impliedPE}</span> · {val(a, m.value)}</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5 leading-relaxed">{m.detail}</div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 mt-3 text-center">
        {[["Low", fv.low], ["Fair value", fv.mid], ["High", fv.high]].map(([l, v], i) => (
          <div key={l as string} className={`rounded-lg py-1.5 ${i === 1 ? "bg-sky-500/15" : "bg-white/4"}`}>
            <div className="text-[10px] text-slate-500">{l}</div>
            <div className={`text-sm font-semibold tabular-nums ${i === 1 ? "text-sky-300" : ""}`}>{val(a, v as number)}</div>
          </div>
        ))}
      </div>
      {a.current && (
        <p className="text-[11px] text-slate-400 mt-2">
          {isIdx ? "Index level today" : "Combined market value today"}: <span className="text-slate-200 font-semibold">{val(a, a.current.marketCap)}</span> → price ÷ fair value ={" "}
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

const xStyle: Record<string, { label: string; cls: string; icon: string }> = {
  verified: { label: "Verified", cls: "bg-emerald-500/15 text-emerald-300", icon: "✓" },
  "minor-differences": { label: "Minor differences", cls: "bg-amber-400/15 text-amber-300", icon: "≈" },
  review: { label: "Needs review", cls: "bg-rose-500/15 text-rose-300", icon: "⚠" },
  unavailable: { label: "No reference", cls: "bg-white/5 text-slate-400", icon: "–" },
};

// Independent expert verification, re-run on every refresh and logged weekly.
function CrossCheckCard({ a }: { a: SectorAnalysis }) {
  const x = a.crossCheck;
  if (!x) return null;
  const st = xStyle[x.status];
  const color = { agree: "#34d399", minor: "#fbbf24", differs: "#f87171", info: "#9aa7b8" } as const;
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-sm font-semibold">✅ Expert cross-check</h3>
        <span className={`chip ${st.cls}`}>{st.icon} {st.label}</span>
      </div>
      <p className="text-[11px] text-slate-400 mb-2">{x.summary}</p>
      <div className="space-y-1.5">
        {x.checks.map((c, i) => (
          <div key={i} className="rounded-lg bg-white/4 px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">{c.metric} <span className="text-slate-500">· {c.source}</span></span>
              <span style={{ color: color[c.status] }} className="font-semibold">{c.status}</span>
            </div>
            <div className="text-[11px] tabular-nums text-slate-400">
              ours <span className="text-slate-200">{c.ours}</span> vs theirs <span className="text-slate-200">{c.theirs}</span>
              {c.diff != null && c.metric !== "Equity risk premium" && <span className="text-slate-500"> ({c.diff >= 0 ? "+" : ""}{(c.diff * 100).toFixed(0)}%)</span>}
            </div>
            {c.note && <div className="text-[10px] text-slate-600 leading-snug">{c.note}</div>}
          </div>
        ))}
      </div>
      {x.log.length > 0 && (
        <div className="mt-2 text-[10px] text-slate-500">
          Verification log: {x.log.map((l) => `${l.week} ${xStyle[l.status]?.icon ?? "?"}`).join(" · ")}
        </div>
      )}
    </div>
  );
}

// This index's backtested calls: what the engine said at each past year-end and what happened next.
function TrackRecordCard({ a }: { a: SectorAnalysis }) {
  const t = a.track;
  if (!t?.length) return null;
  const ccy = a.currency ?? "USD";
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold mb-1">🔬 Track record for this index</h3>
      <div className="text-[11px] text-slate-500 mb-2">What the engine would have said at each year-end (using only data available then), and the index&rsquo;s price return afterwards.</div>
      <table className="w-full text-[11px] tabular-nums">
        <thead><tr className="text-slate-500"><th className="text-left font-medium py-1">Year-end</th><th className="text-right font-medium">Pay per {unitOf(ccy)}</th><th className="text-left font-medium pl-2">Verdict</th><th className="text-right font-medium">Next 3y</th><th className="text-right font-medium">Next 5y</th></tr></thead>
        <tbody>
          {t.map((r) => (
            <tr key={r.year} className="border-t border-white/5">
              <td className="py-1">{r.year}</td>
              <td className="text-right" style={{ color: verdictColor[r.verdictKey] }}>{perUnit(r.pv, ccy)}</td>
              <td className="pl-2" style={{ color: verdictColor[r.verdictKey] }}>{r.verdictKey.replace("very-", "very ").replace("-", " ")}</td>
              <td className="text-right" style={{ color: r.r3 == null ? "#9aa7b8" : r.r3 >= 0 ? "#34d399" : "#f87171" }}>{r.r3 != null ? `${pctS(r.r3, 1, true)}/yr` : "—"}</td>
              <td className="text-right" style={{ color: r.r5 == null ? "#9aa7b8" : r.r5 >= 0 ? "#34d399" : "#f87171" }}>{r.r5 != null ? `${pctS(r.r5, 1, true)}/yr` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[10px] text-slate-600 mt-1">Price returns, excluding dividends. Past results don&rsquo;t guarantee future ones.</p>
    </div>
  );
}

function EtfCard({ a }: { a: SectorAnalysis }) {
  const ccy = a.currency ?? "USD";
  const list = [a.etf, ...a.alternatives].filter((e) => e.symbol !== "—");
  const row = (e: EtfInfo) => (
    <tr key={e.symbol} className="border-t border-white/5">
      <td className="py-1.5">
        <span className="font-semibold">{e.symbol.replace(/\.NS$/, "")}</span>
        {e.recommended && <span className="ml-1.5 text-[9px] px-1 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">PICK</span>}
      </td>
      <td className="text-right">{e.expenseRatio != null ? `${e.expenseRatio}%` : "—"}</td>
      <td className="text-right">{ccyAmt(e.aum, e.currency ?? ccy)}</td>
      <td className="text-right">{ccyAmt(e.dollarVolume, e.currency ?? ccy)}</td>
    </tr>
  );
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold mb-1">🧺 How to own it</h3>
      {list.length ? (
        <>
          <div className="text-[11px] text-slate-500 mb-2">Recommended: the lowest-cost fund with deep liquidity{a.country && a.country !== "US" ? ". Local listings trade in local currency; US-listed funds trade in dollars" : ""}.</div>
          <table className="w-full text-[11px] tabular-nums">
            <thead><tr className="text-slate-500"><th className="text-left font-medium">ETF</th><th className="text-right font-medium">Fee</th><th className="text-right font-medium">Assets</th><th className="text-right font-medium">Traded/day</th></tr></thead>
            <tbody>{list.map(row)}</tbody>
          </table>
        </>
      ) : (
        <div className="text-[11px] text-slate-400">No liquid ETF tracks this index — a low-cost index mutual fund (direct plan) is the practical way to own it.</div>
      )}
    </div>
  );
}
