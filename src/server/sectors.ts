// Sector & index valuation engine — Buffett-style "what is the whole index
// worth?" analysis for the S&P 500, the Dow, and the 11 US sector SPDRs.
//
// Method (all deterministic, all from primary data):
//   1. Constituents + weights: SSGA daily holdings files (SPY, DIA, XL*).
//   2. 12 years of company fundamentals: SEC EDGAR XBRL "frames" (one call per
//      concept per year covers every US filer).
//   3. Historical market caps: Yahoo year-end prices x share counts implied by
//      SEC net income / EPS, normalized across stock splits.
//   4. Aggregate the constituents into index-level P/E history, a chain-linked
//      earnings index (YoY growth on a same-company basis), and quality metrics.
//   5. Normalize earnings against their 10-yr trend, value them three ways
//      (historical multiple, owner-earnings DCF, rate-adjusted multiple), and
//      compare today's market cap with the blended fair value.
//
// Heavy data (≈130 SEC frames + ≈500 price histories) is refreshed weekly in
// small scheduled steps by a dedicated Durable Object instance and stored in its
// SQLite; requests only add live quotes and compute.

import { yahooFetch } from "./market";
import { yahooAuthed } from "./earnings";
import { readXlsx } from "./xlsx";
import { INDIA_INDEXES, NSE_SWITCH, fetchDay, fetchNseLatest, fetchNseYearEnd } from "./nse";
import { FUNDS, FUND_BOND_ETFS, fetchFundHoldings } from "./funds";
import { EXPERT_REFS, WPE_PATHS, fetchDamodaranErp, fetchWorldPe, wpeLatest, wpeYearEnd, type WorldPe } from "./experts";
import { CHINA_INDEXES, JAPAN_INDEXES, KOREA_INDEXES, fetchCsi, fetchKrxLatest, fetchKrxYearEnd, fetchNikkeiLatest, fetchNikkeiYearEnd } from "./asia";
import { DISCLAIMER } from "./types";
import type { Env } from "./types";

export const SECTOR_ENGINE = "__sector_engine__";

const SEC_UA = "FinAgent research (mayurkaura@cloudflare.com)";
export const ERP = 0.045; // equity risk premium over the 10-yr Treasury (long-run implied ERP ≈ 4–5%)
const G_TERMINAL = 0.03; // long-run nominal growth after year 10
const G_CAP = 0.10; // cap on the growth rate fed into the DCF
const DEFAULT_Y10 = 0.045;

// ---------------------------------------------------------------- universe
export interface IndexDef {
  id: string; // SSGA fund whose holdings define the index
  name: string;
  kind: "broad" | "sector";
  etf: string; // recommended (cheapest liquid) ETF
  alts: string[];
  basis: "earnings" | "ffo"; // REITs are valued on FFO (net income + D&A)
  owner: "fcf" | "earnings"; // owner earnings from free cash flow, or earnings (financials, utilities, REITs)
  blurb: string;
}

export const INDEXES: IndexDef[] = [
  { id: "SPY", name: "S&P 500", kind: "broad", etf: "VOO", alts: ["IVV", "SPY"], basis: "earnings", owner: "fcf", blurb: "The 500 largest US companies — Buffett's default recommendation for most investors." },
  { id: "DIA", name: "Dow Jones Industrial Average", kind: "broad", etf: "DIA", alts: [], basis: "earnings", owner: "fcf", blurb: "30 blue-chip US companies (price-weighted index)." },
  { id: "XLK", name: "Technology", kind: "sector", etf: "XLK", alts: ["VGT", "FTEC"], basis: "earnings", owner: "fcf", blurb: "Software, semiconductors and hardware." },
  { id: "XLF", name: "Financials", kind: "sector", etf: "XLF", alts: ["VFH", "FNCL"], basis: "earnings", owner: "earnings", blurb: "Banks, insurers, exchanges and payment networks." },
  { id: "XLV", name: "Health Care", kind: "sector", etf: "XLV", alts: ["VHT", "FHLC"], basis: "earnings", owner: "fcf", blurb: "Pharma, biotech, devices and insurers." },
  { id: "XLE", name: "Energy", kind: "sector", etf: "XLE", alts: ["VDE", "FENY"], basis: "earnings", owner: "fcf", blurb: "Oil & gas producers, refiners and services — highly cyclical." },
  { id: "XLI", name: "Industrials", kind: "sector", etf: "XLI", alts: ["VIS", "FIDU"], basis: "earnings", owner: "fcf", blurb: "Aerospace, machinery, railroads and logistics." },
  { id: "XLY", name: "Consumer Discretionary", kind: "sector", etf: "XLY", alts: ["VCR", "FDIS"], basis: "earnings", owner: "fcf", blurb: "Retail, autos, travel and restaurants." },
  { id: "XLP", name: "Consumer Staples", kind: "sector", etf: "XLP", alts: ["VDC", "FSTA"], basis: "earnings", owner: "fcf", blurb: "Food, beverages, household products — defensive brands." },
  { id: "XLU", name: "Utilities", kind: "sector", etf: "XLU", alts: ["VPU", "FUTY"], basis: "earnings", owner: "earnings", blurb: "Regulated electric, gas and water utilities — bond-like." },
  { id: "XLB", name: "Materials", kind: "sector", etf: "XLB", alts: ["VAW", "FMAT"], basis: "earnings", owner: "fcf", blurb: "Chemicals, metals, mining and packaging — cyclical." },
  { id: "XLRE", name: "Real Estate", kind: "sector", etf: "XLRE", alts: ["VNQ", "FREL"], basis: "ffo", owner: "earnings", blurb: "REITs — valued on FFO (net income + depreciation)." },
  { id: "XLC", name: "Communication Services", kind: "sector", etf: "XLC", alts: ["VOX", "FCOM"], basis: "earnings", owner: "fcf", blurb: "Internet platforms, media and telecom (sector created in 2018)." },
];

// Map any ETF ticker we know (recommended, alternatives, holdings fund) to its index.
export function indexForSymbol(symbol: string): IndexDef | null {
  const s = symbol.trim().toUpperCase();
  return INDEXES.find((d) => d.id === s || d.etf === s || d.alts.includes(s)) ?? null;
}

// Sectors whose companies' cash flows don't fit an FCF lens; excluded from the
// broad-index owner-earnings ratio.
const NON_FCF_FUNDS = ["XLF", "XLRE", "XLU"];

// ---------------------------------------------------------------- storage
export interface SectorStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}
export const getJson = <T>(s: SectorStore, k: string): T | null => {
  const v = s.get(k);
  return v ? (JSON.parse(v) as T) : null;
};
export const setJson = (s: SectorStore, k: string, v: unknown) => s.set(k, JSON.stringify(v));

interface Holdings { asOf: string; rows: [string, number][] }
export interface PriceHist { ye: Record<string, number>; splits: [number, number][]; at: number }
interface Meta { refreshedAt: number; lastYear: number; holdingsAsOf: string; errors: string[] }
interface Job {
  tasks: Task[];
  i: number;
  startedAt: number;
  errors: string[];
}
type Task =
  | { t: "holdings" }
  | { t: "ciks" }
  | { t: "frame"; c: string; y: number }
  | { t: "prices"; tickers: string[] }
  | { t: "nse"; y: number }
  | { t: "nseLatest" }
  | { t: "nseSwitch" }
  | { t: "csi"; code: string }
  | { t: "nk"; y: number }
  | { t: "nkLatest" }
  | { t: "krx"; code: string; y: number }
  | { t: "krxLatest"; code: string }
  | { t: "wpe"; path: string }
  | { t: "erp" }
  | { t: "etfPrices"; tickers: string[] }
  | { t: "funds" }
  | { t: "finish" };

// ---------------------------------------------------------------- SEC concepts
const CONCEPTS: { c: string; unit: string; instant?: boolean }[] = [
  { c: "NetIncomeLoss", unit: "USD" },
  { c: "ProfitLoss", unit: "USD" },
  { c: "EarningsPerShareDiluted", unit: "USD-per-shares" },
  { c: "EarningsPerShareBasic", unit: "USD-per-shares" },
  { c: "StockholdersEquity", unit: "USD", instant: true },
  { c: "Revenues", unit: "USD" },
  { c: "RevenueFromContractWithCustomerExcludingAssessedTax", unit: "USD" },
  { c: "NetCashProvidedByUsedInOperatingActivities", unit: "USD" },
  { c: "PaymentsToAcquirePropertyPlantAndEquipment", unit: "USD" },
  { c: "DepreciationDepletionAndAmortization", unit: "USD" },
  { c: "DepreciationAndAmortization", unit: "USD" },
];

// Last calendar year whose 10-K data is essentially complete (most filers report
// by the end of March).
// First year of stored history per source (deeper than the 10-yr window so the
// backtest can re-run past valuations with a full decade of prior data).
export const HISTORY_START = { nse: 2012, asia: 2008 };

// ETFs whose long price histories are needed: HK/TW/CA/AU valuations (World PE
// Ratio P/E × ETF price) and the US backtest proxy.
export const REFERENCE_ETFS = [
  "EWH", "EWT", "EWC", "EWA", "SPY", "DIA", "XLK", "XLF", "XLV", "XLE", "XLI", "XLY", "XLP", "XLU", "XLB", "XLRE", "XLC",
  "VT", "VGK", "VPL", "EEM", "FLLA", "EWU", "EWG", "EWQ", "EWL",
];

export function lastCompleteYear(now = new Date()): number {
  return now.getUTCMonth() >= 3 ? now.getUTCFullYear() - 1 : now.getUTCFullYear() - 2;
}
const yearsFor = (last: number) => Array.from({ length: 12 }, (_, i) => last - 11 + i);

// ---------------------------------------------------------------- refresh job
export function jobStatus(store: SectorStore): { running: boolean; progress: number; total: number } {
  const job = getJson<Job>(store, "job");
  if (!job || job.i >= job.tasks.length) return { running: false, progress: 0, total: 0 };
  return { running: true, progress: job.i, total: job.tasks.length };
}

// Returns false when a refresh is already in progress (and not stale).
export function startRefresh(store: SectorStore): boolean {
  const job = getJson<Job>(store, "job");
  if (job && job.i < job.tasks.length && Date.now() - job.startedAt < 30 * 60_000) return false;
  setJson(store, "job", { tasks: [{ t: "holdings" }, { t: "ciks" }], i: 0, startedAt: Date.now(), errors: [] } satisfies Job);
  return true;
}

const COST: Record<Task["t"], number> = { holdings: 14, ciks: 2, frame: 2, prices: 10, nse: 4, nseLatest: 4, nseSwitch: 2, csi: 6, nk: 4, nkLatest: 4, krx: 1, krxLatest: 1, wpe: 4, erp: 1, etfPrices: 8, funds: 4, finish: 0 };

// Run one bounded slice of the job (keeps each invocation well under subrequest
// and CPU limits). Returns true while more work remains.
export async function runStep(store: SectorStore): Promise<boolean> {
  const job = getJson<Job>(store, "job");
  if (!job || job.i >= job.tasks.length) return false;
  let spent = 0;
  while (job.i < job.tasks.length && spent < 14) {
    const task = job.tasks[job.i];
    try {
      await runTask(store, job, task);
    } catch (e) {
      job.errors.push(`${task.t}${"c" in task ? `:${task.c}:${task.y}` : ""}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
    }
    job.i++;
    spent += COST[task.t];
  }
  setJson(store, "job", job);
  return job.i < job.tasks.length;
}

async function runTask(store: SectorStore, job: Job, task: Task): Promise<void> {
  const last = lastCompleteYear();
  if (task.t === "holdings") {
    for (const d of INDEXES) {
      const r = await fetch(`https://www.ssga.com/library-content/products/fund-data/etfs/us/holdings-daily-us-en-${d.id.toLowerCase()}.xlsx`, {
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      if (!r.ok) throw new Error(`SSGA ${d.id} ${r.status}`);
      setJson(store, `h:${d.id}`, parseHoldings(await readXlsx(await r.arrayBuffer())));
    }
  } else if (task.t === "ciks") {
    const universe = universeTickers(store);
    const r = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: { "User-Agent": SEC_UA } });
    if (!r.ok) throw new Error(`SEC tickers ${r.status}`);
    const all = (await r.json()) as Record<string, { cik_str: number; ticker: string }>;
    const byTicker = new Map(Object.values(all).map((x) => [x.ticker.toUpperCase(), x.cik_str]));
    const ciks: Record<string, number> = {};
    for (const t of universe) {
      const cik = byTicker.get(t) ?? byTicker.get(t.replace("-", "."));
      if (cik) ciks[t] = cik;
    }
    setJson(store, "ciks", ciks);
    // Queue the data tasks now that the universe is known. Older SEC years are
    // effectively immutable, so only the latest three are re-fetched weekly.
    for (const y of yearsFor(last)) {
      for (const { c } of CONCEPTS) {
        if (y >= last - 2 || !store.get(`f:${c}:${y}`)) job.tasks.push({ t: "frame", c, y });
      }
    }
    const stale = universe.filter((t) => {
      const p = getJson<PriceHist>(store, `p:${t}`);
      return !p || Date.now() - p.at > 25 * 86_400_000 || p.ye[last] == null;
    });
    for (let i = 0; i < stale.length; i += 25) job.tasks.push({ t: "prices", tickers: stale.slice(i, i + 25) });
    // India: NSE's official index P/E history (year-ends are immutable once stored).
    const thisYear = new Date().getUTCFullYear();
    for (let y = HISTORY_START.nse; y < thisYear; y++) if (y >= thisYear - 1 || !store.get(`nse:${y}`)) job.tasks.push({ t: "nse", y });
    if (!store.get("nse:switch")) job.tasks.push({ t: "nseSwitch" });
    job.tasks.push({ t: "nseLatest" });
    // China / Japan / Korea official index valuation histories.
    for (const d of CHINA_INDEXES) job.tasks.push({ t: "csi", code: d.code });
    for (let y = HISTORY_START.asia; y < thisYear; y++) if (y >= thisYear - 1 || !store.get(`nk:${y}`)) job.tasks.push({ t: "nk", y });
    job.tasks.push({ t: "nkLatest" });
    for (const d of KOREA_INDEXES) {
      for (let y = HISTORY_START.asia; y < thisYear; y++) if (y >= thisYear - 1 || !store.get(`krx:${d.code}:${y}`)) job.tasks.push({ t: "krx", code: d.code, y });
      job.tasks.push({ t: "krxLatest", code: d.code });
    }
    // Independent expert references (cross-checks; also the P/E history for HK/TW/CA/AU).
    for (const path of WPE_PATHS) job.tasks.push({ t: "wpe", path });
    job.tasks.push({ t: "erp" });
    for (let i = 0; i < REFERENCE_ETFS.length; i += 6) job.tasks.push({ t: "etfPrices", tickers: REFERENCE_ETFS.slice(i, i + 6) });
    job.tasks.push({ t: "funds" });
    job.tasks.push({ t: "finish" });
  } else if (task.t === "frame") {
    const def = CONCEPTS.find((x) => x.c === task.c)!;
    const r = await fetch(
      `https://data.sec.gov/api/xbrl/frames/us-gaap/${def.c}/${def.unit}/CY${task.y}${def.instant ? "Q4I" : ""}.json`,
      { headers: { "User-Agent": SEC_UA, Accept: "application/json" } },
    );
    if (r.status === 404) return setJson(store, `f:${task.c}:${task.y}`, {});
    if (!r.ok) throw new Error(`SEC frames ${r.status}`);
    const want = new Set(Object.values(getJson<Record<string, number>>(store, "ciks") ?? {}));
    const out: Record<number, number> = {};
    for (const row of ((await r.json()) as any).data ?? []) if (want.has(row.cik)) out[row.cik] = row.val;
    setJson(store, `f:${task.c}:${task.y}`, out);
  } else if (task.t === "prices") {
    await Promise.all(
      task.tickers.map(async (t) => {
        try {
          setJson(store, `p:${t}`, await priceHistory(t));
        } catch {
          /* keep any previous copy; the ticker is simply excluded from history */
        }
      }),
    );
  } else if (task.t === "nse") {
    const day = await fetchNseYearEnd(task.y);
    if (day) setJson(store, `nse:${task.y}`, day);
  } else if (task.t === "nseSwitch") {
    const [pre, post] = await Promise.all([fetchDay(NSE_SWITCH.pre), fetchDay(NSE_SWITCH.post)]);
    if (pre && post) setJson(store, "nse:switch", { pre, post });
  } else if (task.t === "csi") {
    setJson(store, `csi:${task.code}`, await fetchCsi(task.code));
  } else if (task.t === "nk") {
    const row = await fetchNikkeiYearEnd(task.y);
    if (row) setJson(store, `nk:${task.y}`, row);
  } else if (task.t === "nkLatest") {
    const snap = await fetchNikkeiLatest();
    if (snap) setJson(store, "nk:latest", snap);
  } else if (task.t === "krx") {
    const row = await fetchKrxYearEnd(task.code, task.y);
    if (row) setJson(store, `krx:${task.code}:${task.y}`, row);
  } else if (task.t === "krxLatest") {
    const snap = await fetchKrxLatest(task.code);
    if (snap) setJson(store, `krx:${task.code}:latest`, snap);
  } else if (task.t === "wpe") {
    setJson(store, `wpe:${task.path}`, await fetchWorldPe(task.path));
  } else if (task.t === "funds") {
    for (const f of FUNDS) {
      try {
        setJson(store, `fund:${f.symbol}`, await fetchFundHoldings(f.symbol));
      } catch (e) {
        job.errors.push(`funds:${f.symbol}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
      }
    }
  } else if (task.t === "erp") {
    setJson(store, "erp:damodaran", await fetchDamodaranErp());
  } else if (task.t === "etfPrices") {
    await Promise.all(task.tickers.map(async (t) => {
      try {
        setJson(store, `etfp:${t}`, await priceHistory(t, "max"));
      } catch {
        /* keep the previous copy */
      }
    }));
  } else if (task.t === "nseLatest") {
    const day = await fetchNseLatest();
    if (day) setJson(store, "nse:latest", day);
  } else if (task.t === "finish") {
    const h = getJson<Holdings>(store, "h:SPY");
    setJson(store, "meta", { refreshedAt: Date.now(), lastYear: last, holdingsAsOf: h?.asOf ?? "", errors: job.errors.slice(0, 20) } satisfies Meta);
    computed = null;
  }
}

function parseHoldings(grid: string[][]): Holdings {
  const asOf = grid.find((r) => /^Holdings/i.test(r[0] ?? ""))?.[1]?.replace(/^As of\s*/i, "") ?? "";
  const head = grid.findIndex((r) => r[0] === "Name" && r[1] === "Ticker");
  if (head < 0) throw new Error("holdings header not found");
  const wCol = grid[head].indexOf("Weight");
  const rows: [string, number][] = [];
  for (const r of grid.slice(head + 1)) {
    const ticker = (r[1] ?? "").trim().toUpperCase().replace(/\./g, "-");
    const w = Number(r[wCol]);
    if (!ticker || ticker === "-" || !/^[A-Z][A-Z0-9-]{0,6}$/.test(ticker) || !isFinite(w) || w <= 0) continue;
    rows.push([ticker, w]);
  }
  if (rows.length < 10) throw new Error("too few holdings parsed");
  return { asOf, rows };
}

function universeTickers(store: SectorStore): string[] {
  const set = new Set<string>();
  for (const d of INDEXES) for (const [t] of getJson<Holdings>(store, `h:${d.id}`)?.rows ?? []) set.add(t);
  return [...set];
}

// Year-end closes (split-adjusted to today's share basis) + split history.
async function priceHistory(ticker: string, range = "15y"): Promise<PriceHist> {
  const j = await yahooFetch(`/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1mo&range=${range}&events=split`);
  const res = j?.chart?.result?.[0];
  if (!res) throw new Error("no chart");
  const ts: number[] = res.timestamp ?? [];
  const close: (number | null)[] = res.indicators?.quote?.[0]?.close ?? [];
  const ye: Record<string, number> = {};
  for (let i = 0; i < ts.length; i++) {
    if (close[i] == null) continue;
    ye[new Date(ts[i] * 1000).getUTCFullYear()] = close[i]!; // monthly bars ascend, so the last one per year wins
  }
  const splits: [number, number][] = Object.values(res.events?.splits ?? {})
    .map((s: any) => [s.date, s.numerator / s.denominator] as [number, number])
    .filter(([, f]) => isFinite(f) && f > 0)
    .sort((a, b) => a[0] - b[0]);
  return { ye, splits, at: Date.now() };
}

// ---------------------------------------------------------------- live inputs
// Quotes are fetched by the caller (the Worker or a user agent) and passed in,
// because the engine instance's own Yahoo access can be rate-limited after its
// bulk price-history refresh. The last good set is persisted as a fallback.
export interface Quote { price: number; cap: number | null; eps: number | null; er: number | null; aum: number | null; dollarVol: number | null; name: string; pe?: number | null; dy?: number | null }
export type Quotes = Record<string, Quote>;
let quoteCache: { at: number; key: string; quotes: Quotes } | null = null;

export async function fetchQuotes(tickers: string[]): Promise<Quotes> {
  const key = tickers.length + ":" + tickers.slice(0, 5).join(",");
  if (quoteCache && quoteCache.key === key && Date.now() - quoteCache.at < 15 * 60_000) return quoteCache.quotes;
  const out: Quotes = {};
  const fields = "regularMarketPrice,marketCap,epsTrailingTwelveMonths,trailingPE,netExpenseRatio,netAssets,averageDailyVolume3Month,shortName,longName,yield,trailingAnnualDividendYield";
  for (let i = 0; i < tickers.length; i += 50) {
    const batch = tickers.slice(i, i + 50);
    const j = await yahooAuthed(`/v7/finance/quote?symbols=${encodeURIComponent(batch.join(","))}&fields=${fields}`);
    for (const q of j?.quoteResponse?.result ?? []) {
      if (!q.regularMarketPrice) continue;
      out[q.symbol] = {
        price: q.regularMarketPrice,
        cap: q.marketCap ?? null,
        eps: q.epsTrailingTwelveMonths ?? null,
        er: q.netExpenseRatio ?? null,
        aum: q.netAssets ?? null,
        dollarVol: q.averageDailyVolume3Month ? q.averageDailyVolume3Month * q.regularMarketPrice : null,
        name: q.longName || q.shortName || q.symbol,
        pe: q.trailingPE ?? null,
        dy: q.yield != null ? q.yield / 100 : q.trailingAnnualDividendYield ?? null,
      };
    }
  }
  if (Object.keys(out).length < tickers.length * 0.8) throw new Error("yahoo: incomplete quote set");
  quoteCache = { at: Date.now(), key, quotes: out };
  return out;
}

// Every ticker the engine needs live quotes for (constituents + ETFs).
export function quoteUniverse(store: SectorStore): string[] {
  return [...new Set([
    ...universeTickers(store),
    ...INDEXES.flatMap((d) => [d.etf, ...d.alts]),
    ...INDIA_INDEXES.flatMap((d) => (d.etf ? [d.etf.symbol] : [])),
    ...[...CHINA_INDEXES, ...JAPAN_INDEXES, ...KOREA_INDEXES].flatMap((d) => [...(d.etf ? [d.etf.symbol] : []), ...(d.alts ?? [])]),
    ...REFERENCE_ETFS, "INDA", "FXI", "FLCA", "FLAU", "FLTW", "ACWI", "IEUR", "VWO", "IEMG", "VEA", "VXUS",
    ...FUNDS.map((f) => f.symbol), ...FUND_BOND_ETFS,
  ])];
}

// Provided quotes → engine fetch → last persisted snapshot.
export async function resolveQuotes(store: SectorStore, provided: Quotes | null): Promise<{ quotes: Quotes; at: number }> {
  let quotes = provided && Object.keys(provided).length ? provided : null;
  if (!quotes) quotes = await fetchQuotes(quoteUniverse(store)).catch(() => null);
  if (quotes) {
    setJson(store, "quotes", { at: Date.now(), quotes });
    return { quotes, at: Date.now() };
  }
  const snap = getJson<{ at: number; quotes: Quotes }>(store, "quotes");
  if (!snap) throw new Error("live prices are temporarily unavailable (Yahoo rate limit) — please retry in a minute");
  return snap;
}

// 10-yr government bond yield (FRED): latest value + each year's closing value.
// US uses the daily Treasury series; other countries use OECD monthly series.
export interface Yields { now: number; byYear: Record<number, number>; live: boolean }
const yieldCache = new Map<string, Yields & { at: number }>();
export async function bondYields(env: Env, series = "DGS10", fallback = DEFAULT_Y10): Promise<Yields> {
  const hit = yieldCache.get(series);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit;
  if (!env.FRED_API_KEY) return { now: fallback, byYear: {}, live: false };
  const base = `https://api.stlouisfed.org/fred/series/observations?series_id=${series}&api_key=${env.FRED_API_KEY}&file_type=json`;
  try {
    const [latest, annual] = await Promise.all([
      fetch(`${base}&sort_order=desc&limit=10`).then((r) => r.json() as Promise<any>),
      fetch(`${base}&frequency=a&aggregation_method=eop&observation_start=2000-01-01`).then((r) => r.json() as Promise<any>),
    ]);
    const now = Number((latest.observations ?? []).find((o: any) => o.value !== ".")?.value) / 100;
    const byYear: Record<number, number> = {};
    for (const o of annual.observations ?? []) if (o.value !== ".") byYear[Number(o.date.slice(0, 4))] = Number(o.value) / 100;
    if (!isFinite(now) || now <= 0) throw new Error("no yield");
    const v = { at: Date.now(), now, byYear, live: true };
    yieldCache.set(series, v);
    return v;
  } catch {
    return { now: fallback, byYear: {}, live: false };
  }
}
const treasuryYields = (env: Env) => bondYields(env);

// ---------------------------------------------------------------- per-company panel
interface Company {
  cik: number;
  ticker: string;
  capNow: number | null;
  eTtm: number | null; // trailing-12-month net income
  ni: Record<number, number>;
  da: Record<number, number>;
  equity: Record<number, number>;
  revenue: Record<number, number>;
  fcf: Record<number, number>;
  cap: Record<number, number>; // year-end market cap
}

function buildCompanies(store: SectorStore, quotes: Map<string, Quote>, years: number[]): Map<number, Company> {
  const ciks = getJson<Record<string, number>>(store, "ciks") ?? {};
  const frame = (c: string, y: number) => getJson<Record<string, number>>(store, `f:${c}:${y}`) ?? {};
  const F: Record<string, Record<number, Record<string, number>>> = {};
  for (const { c } of CONCEPTS) {
    F[c] = {};
    for (const y of years) F[c][y] = frame(c, y);
  }
  const pick = (cik: number, y: number, ...cs: string[]) => {
    for (const c of cs) {
      const v = F[c][y]?.[cik];
      if (v != null && isFinite(v)) return v;
    }
    return null;
  };

  // Group share classes (GOOGL/GOOG) under one company; the most valuable
  // listing supplies the price history.
  const byCik = new Map<number, string[]>();
  for (const [t, cik] of Object.entries(ciks)) byCik.set(cik, [...(byCik.get(cik) ?? []), t]);

  const out = new Map<number, Company>();
  for (const [cik, tickers] of byCik) {
    const quoted = tickers.filter((t) => quotes.has(t)).sort((a, b) => (quotes.get(b)!.cap ?? 0) - (quotes.get(a)!.cap ?? 0));
    const ticker = quoted[0] ?? tickers[0];
    const q = quotes.get(ticker);
    const capNow = q?.cap ?? null;
    const sharesNow = q && capNow ? capNow / q.price : null; // share-equivalents in today's basis
    const co: Company = {
      cik, ticker, capNow,
      eTtm: q?.eps != null && sharesNow ? q.eps * sharesNow : null,
      ni: {}, da: {}, equity: {}, revenue: {}, fcf: {}, cap: {},
    };
    const implied: Record<number, number> = {};
    for (const y of years) {
      const ni = pick(cik, y, "NetIncomeLoss", "ProfitLoss");
      if (ni != null) co.ni[y] = ni;
      const da = pick(cik, y, "DepreciationDepletionAndAmortization", "DepreciationAndAmortization");
      if (da != null) co.da[y] = da;
      const eq = pick(cik, y, "StockholdersEquity");
      if (eq != null) co.equity[y] = eq;
      const rev = pick(cik, y, "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax");
      if (rev != null && rev > 0) co.revenue[y] = rev;
      const ocf = pick(cik, y, "NetCashProvidedByUsedInOperatingActivities");
      if (ocf != null) co.fcf[y] = ocf - (pick(cik, y, "PaymentsToAcquirePropertyPlantAndEquipment") ?? 0);
      const eps = pick(cik, y, "EarningsPerShareDiluted", "EarningsPerShareBasic");
      if (ni != null && eps != null && Math.abs(eps) > 0.005 && Math.sign(ni) === Math.sign(eps)) implied[y] = ni / eps;
    }

    // Historical market cap = year-end price x share count, where the share
    // count is today's count scaled by SEC-implied share changes. Older SEC
    // values can be stated in a pre-split basis, so each ratio is corrected by
    // the split combination that makes it plausible (within 3x).
    const hist = getJson<PriceHist>(store, `p:${ticker}`);
    if (hist && sharesNow) {
      const refYear = Math.max(...Object.keys(implied).map(Number), -Infinity);
      const factors = contiguousProducts(hist.splits.map(([, f]) => f));
      for (const y of years) {
        const close = hist.ye[y];
        if (close == null) continue;
        let ratio = 1;
        if (isFinite(refYear) && implied[y] != null) {
          const raw = implied[y] / implied[refYear];
          const best = factors.reduce((b, f) => (Math.abs(Math.log(raw * f)) < Math.abs(Math.log(raw * b)) ? f : b), 1);
          const r = raw * best;
          if (r > 1 / 3 && r < 3) ratio = r;
        }
        const cap = close * sharesNow * ratio;
        if (capNow && cap / capNow > 1 / 300 && cap / capNow < 20) co.cap[y] = cap;
      }
    }
    out.set(cik, co);
  }
  return out;
}

function contiguousProducts(f: number[]): number[] {
  const out = [1];
  for (let i = 0; i < f.length; i++) {
    let p = 1;
    for (let j = i; j < f.length; j++) out.push((p *= f[j]));
  }
  return out;
}

// ---------------------------------------------------------------- statistics helpers
export const rankText = (p: number, n: number) =>
  p <= 0 ? `below every one of the last ${n} year-ends` : p >= 1 ? `above every one of the last ${n} year-ends` : `higher than ${Math.round(p * 100)}% of the last ${n} year-ends`;
export const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const round = (x: number | null | undefined, dp = 2) => (x == null || !isFinite(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
export const pct = (x: number | null | undefined, dp = 1) => (x == null ? "n/a" : `${(x * 100).toFixed(dp)}%`);

// Theil–Sen line: median of pairwise slopes. Robust to a single boom or bust
// year (e.g. a commodity trough), which would drag an ordinary least-squares fit.
export function robustTrend(pts: [number, number][]): { a: number; b: number; r2: number } | null {
  if (pts.length < 5) return null;
  const slopes: number[] = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) slopes.push((pts[j][1] - pts[i][1]) / (pts[j][0] - pts[i][0]));
  const b = median(slopes)!;
  const a = median(pts.map(([x, y]) => y - b * x))!;
  const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const ssTot = pts.reduce((s, [, y]) => s + (y - my) ** 2, 0);
  const ssRes = pts.reduce((s, [x, y]) => s + (y - (a + b * x)) ** 2, 0);
  return { a, b, r2: ssTot ? Math.max(0, 1 - ssRes / ssTot) : 1 };
}

// ---------------------------------------------------------------- analysis types
export interface EtfInfo { symbol: string; name: string; price: number | null; expenseRatio: number | null; aum: number | null; dollarVolume: number | null; recommended: boolean; currency?: string }
export interface HistoryRow {
  year: number; pe: number | null; earnings: number | null; growth: number | null; earningsIndex: number | null; coverage: number; y10: number | null;
  peBottomUp?: number | null; // company-by-company back-cast P/E (survivorship-biased), kept for reference
}
export interface FairMethod { key: string; label: string; value: number; impliedPE: number; detail: string }
export interface QualityCheck { label: string; status: "pass" | "partial" | "fail"; detail: string }
export type VerdictKey = "deep-value" | "undervalued" | "fair" | "overvalued" | "very-overvalued" | "unknown";

export interface SectorAnalysis {
  id: string;
  name: string;
  country?: string; // ISO code (US, IN, …)
  currency?: string;
  unit?: "aggregate" | "index"; // aggregate $ values (bottom-up) or index points (top-down)
  method?: string; // short description of the data method
  indexLevel?: number | null;
  fairIndexLevel?: number | null;
  bondLabel?: string; // e.g. "India 10-yr G-Sec"
  crossCheck?: import("./crosscheck").CrossCheck; // independent expert verification
  anchor?: { source: "bottom-up" | "world-pe"; scale: number | null; bottomUpMedian: number | null; trendSource: "bottom-up" | "index-level" };
  track?: { year: number; pv: number; verdictKey: VerdictKey; r3: number | null; r5: number | null }[]; // backtested past calls
  kind: "broad" | "sector";
  blurb: string;
  etf: EtfInfo;
  alternatives: EtfInfo[];
  constituents: number;
  coverage: number; // share of index weight with usable data (current)
  holdingsAsOf: string;
  current: { marketCap: number; earningsTTM: number; pe: number; earningsYield: number } | null;
  history: HistoryRow[];
  stats: {
    medianPE: number | null; avgPE: number | null; minPE: number | null; maxPE: number | null;
    pePercentile: number | null; peYears: number;
    cagr10: number | null; trendGrowth: number | null; trendR2: number | null; lastYoY: number | null; ttmGrowth: number | null;
  };
  fairEarnings: { ttm: number; trend: number | null; normalized: number; vsTrend: number | null; rule: string } | null;
  methods: FairMethod[];
  fairValue: { low: number; mid: number; high: number; fairPE: number } | null;
  priceToValue: number | null;
  discount: number | null; // + = discount, − = premium
  centsPerDollar: number | null;
  etfFairPrice: number | null;
  verdict: string;
  verdictKey: VerdictKey;
  buyZone: boolean;
  reasons: string[];
  flags: { level: "warn" | "info"; text: string }[];
  quality: { grade: string; score: number; roe: number | null; roeAvg: number | null; netMargin: number | null; cashConversion: number | null; checks: QualityCheck[] };
  rates: { treasury10y: number; erp: number; discountRate: number; live: boolean };
  confidence: "high" | "medium" | "low";
  dataAsOf: { fundamentalsThrough: number; prices: string; refreshedAt: string };
  disclaimer: string;
}

export interface SectorSummary {
  id: string; name: string; kind: "broad" | "sector" | "fund"; country?: string; etf: string; etfPrice: number | null; expenseRatio: number | null;
  pe: number | null; medianPE: number | null; priceToValue: number | null; centsPerDollar: number | null; discount: number | null;
  verdict: string; verdictKey: VerdictKey; grade: string; trendGrowth: number | null; confidence: string; buyZone: boolean; flags: number;
  caveat?: string; // most important warning (for chat grounding)
  xcheck?: string; // cross-check status
}

// ---------------------------------------------------------------- compute
let computed: { key: string; at: number; byId: Map<string, SectorAnalysis> } | null = null;

export async function analyzeAll(store: SectorStore, env: Env, provided: Quotes | null = null): Promise<Map<string, SectorAnalysis> | null> {
  const meta = getJson<Meta>(store, "meta");
  if (!meta) return null;
  if (computed && computed.key === String(meta.refreshedAt) && Date.now() - computed.at < 15 * 60_000) return computed.byId;

  const years = yearsFor(meta.lastYear);
  const [{ quotes: q, at: pricesAt }, rates] = await Promise.all([resolveQuotes(store, provided), treasuryYields(env)]);
  const quotes = new Map(Object.entries(q));
  const companies = buildCompanies(store, quotes, years);
  const ciks = getJson<Record<string, number>>(store, "ciks") ?? {};
  const nonFcf = new Set<number>();
  for (const id of NON_FCF_FUNDS) for (const [t] of getJson<Holdings>(store, `h:${id}`)?.rows ?? []) if (ciks[t]) nonFcf.add(ciks[t]);

  const byId = new Map<string, SectorAnalysis>();
  for (const def of INDEXES) {
    const h = getJson<Holdings>(store, `h:${def.id}`);
    if (!h) continue;
    const ref = EXPERT_REFS[def.id];
    const indexLevel = {
      wpe: ref ? getJson<WorldPe>(store, `wpe:${ref.wpe}`) : null,
      px: getJson<PriceHist>(store, `etfp:${def.id}`),
    };
    byId.set(def.id, analyzeIndex(def, h, companies, ciks, quotes, rates, years, meta, nonFcf, pricesAt, indexLevel));
  }
  computed = { key: String(meta.refreshedAt), at: Date.now(), byId };
  return byId;
}

function analyzeIndex(
  def: IndexDef,
  h: Holdings,
  companies: Map<number, Company>,
  ciks: Record<string, number>,
  quotes: Map<string, Quote>,
  rates: { now: number; byYear: Record<number, number>; live: boolean },
  years: number[],
  meta: Meta,
  nonFcf: Set<number>,
  pricesAt: number,
  indexLevel: { wpe: WorldPe | null; px: PriceHist | null },
): SectorAnalysis {
  const last = meta.lastYear;
  // Constituents (share classes merged) with their index weight.
  const weightByCik = new Map<number, number>();
  let totalW = 0;
  for (const [t, w] of h.rows) {
    totalW += w;
    const cik = ciks[t];
    if (cik) weightByCik.set(cik, (weightByCik.get(cik) ?? 0) + w);
  }
  const members = [...weightByCik.keys()].map((c) => companies.get(c)).filter((c): c is Company => !!c);
  const W = (c: Company) => (weightByCik.get(c.cik) ?? 0) / totalW;
  const ffo = def.basis === "ffo";
  const E = (c: Company, y: number) => (c.ni[y] == null ? null : c.ni[y] + (ffo ? c.da[y] ?? 0 : 0));
  const ETtm = (c: Company) => (c.eTtm == null ? null : c.eTtm + (ffo ? c.da[last] ?? 0 : 0));

  // ---- current valuation (live caps vs trailing-12-month earnings)
  let capNow = 0, eNow = 0, covNow = 0;
  for (const c of members) {
    const e = ETtm(c);
    if (c.capNow == null || e == null) continue;
    capNow += c.capNow; eNow += e; covNow += W(c);
  }
  const current = capNow > 0 && eNow > 0 ? { marketCap: capNow, earningsTTM: eNow, pe: capNow / eNow, earningsYield: eNow / capNow } : null;

  // Same-company earnings ratio between two periods (handles index entrants and
  // exits): Σ earnings(b) / Σ earnings(a) over members reporting both.
  const linkRatio = (ea: (c: Company) => number | null, eb: (c: Company) => number | null) => {
    let s0 = 0, s1 = 0;
    for (const c of members) {
      const x = ea(c), y = eb(c);
      if (x == null || y == null) continue;
      s0 += x; s1 += y;
    }
    return { s0, s1 };
  };

  // ---- history: P/E (same-company caps & earnings) + chain-linked earnings index.
  // The index links each profitable year to the last profitable one, so an
  // aggregate loss year (energy 2020) shows as a gap instead of breaking the chain.
  const history: HistoryRow[] = [];
  let ref: { year: number; index: number } | null = null;
  for (let k = 0; k < years.length; k++) {
    const y = years[k];
    let cap = 0, earn = 0, cov = 0, earnAll = 0;
    for (const c of members) {
      const e = E(c, y);
      if (e == null) continue;
      earnAll += e;
      if (c.cap[y] == null) continue;
      cap += c.cap[y]; earn += e; cov += W(c);
    }
    let growth: number | null = null;
    if (k > 0) {
      const { s0, s1 } = linkRatio((c) => E(c, years[k - 1]), (c) => E(c, y));
      if (s0 > 0) growth = s1 / s0 - 1;
    }
    let index: number | null = null;
    if (!ref) {
      if (earnAll > 0) index = 100;
    } else {
      const { s0, s1 } = linkRatio((c) => E(c, ref!.year), (c) => E(c, y));
      if (s0 > 0 && s1 > 0) index = ref.index * (s1 / s0);
    }
    if (index != null) ref = { year: y, index };
    history.push({
      year: y,
      pe: cov >= 0.5 && earn > 0 && cap / earn < 250 ? round(cap / earn, 1) : null,
      earnings: earnAll || null,
      growth: round(growth, 4),
      earningsIndex: round(index, 1),
      coverage: round(cov, 2) ?? 0,
      y10: rates.byYear[y] ?? null,
    });
  }

  // TTM growth vs the last complete year, same companies.
  const ttmLink = linkRatio((c) => E(c, last), ETtm);
  const ttmGrowth = ttmLink.s0 > 0 ? ttmLink.s1 / ttmLink.s0 - 1 : null;

  // ---- survivorship-free P/E history
  // Back-casting today's members inflates past P/Es (today's winners earned
  // less back then). World PE Ratio's index-level P/E reflects the actual
  // members at each date; rescale it by today's ratio of our P/E to theirs so
  // earnings-definition differences (GAAP vs adjusted, weighting) cancel out.
  const bottomUpMedian = median(history.slice(-10).map((r) => r.pe).filter((x): x is number => x != null));
  let anchorScale: number | null = null;
  const wpeRef = indexLevel.wpe;
  const theirNow = wpeRef ? wpeLatest(wpeRef)?.pe ?? null : null;
  if (wpeRef && theirNow && current && def.basis !== "ffo") {
    const sc = current.pe / theirNow;
    if (sc >= 0.7 && sc <= 1.45) {
      anchorScale = sc;
      for (const row of history) {
        row.peBottomUp = row.pe;
        const theirs = wpeYearEnd(wpeRef, row.year);
        if (theirs != null) row.pe = round(theirs * sc, 1);
      }
    }
  }

  // ---- P/E statistics over the last 10 year-ends
  const peHist = history.slice(-10).map((r) => r.pe).filter((x): x is number => x != null);
  const medianPE = median(peHist);
  const pePercentile = current && peHist.length ? peHist.filter((p) => p <= current.pe).length / peHist.length : null;

  // ---- earnings trend (log-linear fit of the chain index)
  // Index-level earnings (ETF price ÷ index P/E) when available — free of the
  // survivorship bias that inflates same-company growth of today's members.
  const px = indexLevel.px;
  const lvlE = (y: number) => {
    const pe = wpeRef ? wpeYearEnd(wpeRef, y) : null;
    return anchorScale != null && px?.ye[y] && pe ? px.ye[y] / pe : null;
  };
  const lvlPts = history.slice(-11).map((r) => [r.year, lvlE(r.year)] as [number, number | null]).filter((p): p is [number, number] => p[1] != null && p[1] > 0).map(([y, e]) => [y, Math.log(e)] as [number, number]);
  const useLevel = lvlPts.length >= 8;
  const idxPts = useLevel ? lvlPts : history.slice(-11).filter((r) => r.earningsIndex != null).map((r) => [r.year, Math.log(r.earningsIndex!)] as [number, number]);
  const fit = robustTrend(idxPts);
  const trendGrowth = fit ? Math.exp(fit.b) - 1 : null;
  const lastRow = history[history.length - 1];
  // Point-to-point CAGR over the decade, using 3-yr averages at each end so a
  // single peak/trough year can't dominate.
  const avgIdx = (rows: HistoryRow[]) => mean(rows.map((r) => (useLevel ? lvlE(r.year) : r.earningsIndex)).filter((x): x is number => x != null && x > 0));
  const endAvg = avgIdx(history.slice(-3)), startAvg = avgIdx(history.slice(-13, -10));
  const cagr10 = endAvg && startAvg ? (endAvg / startAvg) ** (1 / 10) - 1 : null;
  const yearFrac = clamp((Date.now() - Date.UTC(last, 11, 31)) / (365.25 * 86_400_000), 0, 1);
  // TTM on the same index scale, linked from the last profitable year.
  let idxTtm: number | null = null;
  if (ref) {
    const l = linkRatio((c) => E(c, ref!.year), ETtm);
    if (l.s0 > 0 && l.s1 > 0) idxTtm = ref.index * (l.s1 / l.s0);
  }
  // Where today's earnings sit vs trend, on the same basis as the trend fit.
  const pxNow = quotes.get(def.id)?.price ?? null;
  const lvlNow = useLevel && pxNow && theirNow ? pxNow / theirNow : null;
  const vsTrend = !fit ? null
    : useLevel ? (lvlNow ? lvlNow / Math.exp(fit.a + fit.b * (last + yearFrac)) : null)
    : idxTtm ? idxTtm / Math.exp(fit.a + fit.b * (last + yearFrac)) : null;

  // ---- normalized ("fair") earnings
  let fairEarnings: SectorAnalysis["fairEarnings"] = null;
  if (current) {
    const trendE = vsTrend ? current.earningsTTM / vsTrend : null;
    let normalized = current.earningsTTM;
    let rule = "Trailing earnings used as-is (not enough history for a reliable trend).";
    if (trendE && vsTrend && fit) {
      // Weight current vs trend earnings by how dependable the trend has been:
      // steady compounders (high R²) keep most of today's earnings; cyclicals
      // (low R²) are pulled toward their through-the-cycle trend.
      const w = clamp(fit.r2, 0.25, 0.75);
      normalized = w * current.earningsTTM + (1 - w) * trendE;
      const pos = Math.abs(vsTrend - 1) < 0.05 ? "in line with" : `${pct(Math.abs(vsTrend - 1), 0)} ${vsTrend > 1 ? "above" : "below"}`;
      rule = `Trailing earnings are ${pos} their 10-yr trend${useLevel ? " (measured on the index's actual historical earnings, free of survivorship bias)" : ""}. Fair earnings = ${pct(w, 0)} current + ${pct(1 - w, 0)} trend — the weighting follows how steady this index's earnings have been (trend fit R² ${fit.r2.toFixed(2)}), so cyclical peaks and troughs are smoothed while steady growers keep more of today's earnings.`;
    }
    fairEarnings = { ttm: current.earningsTTM, trend: trendE, normalized, vsTrend: round(vsTrend, 3), rule };
  }

  // ---- fair value: three methods
  const methods: FairMethod[] = [];
  const discountRate = rates.now + ERP;
  let cashConversion: number | null = null;
  if (def.owner === "fcf") {
    let f = 0, n = 0;
    for (const c of members) {
      if (nonFcf.has(c.cik)) continue;
      for (const y of years.slice(-5)) if (c.fcf[y] != null && c.ni[y] != null) { f += c.fcf[y]; n += c.ni[y]; }
    }
    cashConversion = n > 0 ? f / n : null;
  }
  if (fairEarnings && fairEarnings.normalized > 0) {
    const En = fairEarnings.normalized;
    if (medianPE) {
      methods.push({
        key: "multiple", label: "Historical multiple", value: En * medianPE, impliedPE: medianPE,
        detail: anchorScale != null
          ? `Normalized earnings × 10-yr median P/E of ${medianPE.toFixed(1)} — the index's actual historical P/E (World PE Ratio), rescaled ×${anchorScale.toFixed(2)} to our earnings basis. The company-by-company back-cast gave ${bottomUpMedian?.toFixed(1) ?? "n/a"}, inflated by survivorship bias.`
          : `Normalized earnings × 10-yr median P/E of ${medianPE.toFixed(1)}.`,
      });
    }
    const ownerRatio = def.owner === "fcf" ? clamp(cashConversion ?? 0.85, 0.6, 1) : 1;
    // Conservative growth: the lower of the trend rate and the 10-yr CAGR.
    const gHist = [trendGrowth, cagr10].filter((x): x is number => x != null);
    const g0 = clamp(gHist.length ? Math.min(...gHist) : G_TERMINAL, 0, G_CAP);
    const r = Math.max(discountRate, G_TERMINAL + 0.02);
    let oe = En * ownerRatio, pv = 0;
    for (let t = 1; t <= 10; t++) {
      oe *= 1 + (g0 + ((G_TERMINAL - g0) * (t - 1)) / 9);
      pv += oe / (1 + r) ** t;
    }
    pv += (oe * (1 + G_TERMINAL)) / (r - G_TERMINAL) / (1 + r) ** 10;
    methods.push({
      key: "dcf", label: "Owner-earnings DCF", value: pv, impliedPE: pv / En,
      detail: `${def.owner === "fcf" ? `Owner earnings = ${pct(ownerRatio, 0)} of normalized earnings (5-yr cash conversion)` : "Owner earnings = normalized earnings"}; growth ${pct(g0)} fading to ${pct(G_TERMINAL, 0)} over 10 yrs; discounted at ${pct(r)} (10-yr Treasury ${pct(rates.now, 2)} + ${pct(ERP)} equity premium).`,
    });
    const spreads = history.slice(-10).filter((h) => h.pe && h.y10 != null).map((h) => 1 / h.pe! - h.y10!);
    const medSpread = median(spreads);
    if (rates.live && medSpread != null && spreads.length >= 5) {
      const fairEY = Math.max(0.025, rates.now + medSpread);
      methods.push({
        key: "rates", label: "Rate-adjusted multiple", value: En / fairEY, impliedPE: 1 / fairEY,
        detail: `Historically this index's earnings yield ran ${medSpread >= 0 ? "+" : ""}${(medSpread * 100).toFixed(1)} pts vs the 10-yr Treasury (median). Applying that gap to today's ${pct(rates.now, 2)} Treasury gives a fair earnings yield of ${pct(fairEY)} → fair P/E ${(1 / fairEY).toFixed(1)}.`,
      });
    }
  }
  const values = methods.map((m) => m.value);
  const fairValue = values.length && fairEarnings
    ? { low: Math.min(...values), mid: median(values)!, high: Math.max(...values), fairPE: median(values)! / fairEarnings.ttm }
    : null;
  const priceToValue = fairValue && current ? current.marketCap / fairValue.mid : null;

  // ---- quality (aggregate Buffett checklist)
  const ratio = (num: (c: Company, y: number) => number | null, den: (c: Company, y: number) => number | null, y: number) => {
    let a = 0, b = 0;
    for (const c of members) {
      const x = num(c, y), d = den(c, y);
      if (x == null || d == null) continue;
      a += x; b += d;
    }
    return b > 0 ? a / b : null;
  };
  const roeBy = years.map((y) => ratio((c, yy) => c.ni[yy] ?? null, (c, yy) => c.equity[yy] ?? null, y));
  const marginBy = years.map((y) => ratio((c, yy) => (c.revenue[yy] != null ? c.ni[yy] ?? null : null), (c, yy) => (c.ni[yy] != null ? c.revenue[yy] ?? null : null), y));
  const roeVals = roeBy.slice(-10).filter((x): x is number => x != null);
  const marginVals = marginBy.slice(-10).filter((x): x is number => x != null);
  const roeAvg = mean(roeVals);
  const marginAvg = mean(marginVals);
  const declines = history.slice(-10).filter((h) => h.growth != null && h.growth < 0).length;
  const checks: QualityCheck[] = [];
  const add = (label: string, status: QualityCheck["status"], detail: string) => checks.push({ label, status, detail });
  if (roeAvg != null) add("High returns on equity", roeAvg >= 0.15 ? "pass" : roeAvg >= 0.1 ? "partial" : "fail", `10-yr average ROE ${pct(roeAvg)} (latest ${pct(roeBy[roeBy.length - 1])})`);
  if (marginAvg != null) add("Healthy profit margins", marginAvg >= 0.1 ? "pass" : marginAvg >= 0.05 ? "partial" : "fail", `10-yr average net margin ${pct(marginAvg)}`);
  if (cashConversion != null) add("Earnings backed by cash", cashConversion >= 0.8 ? "pass" : cashConversion >= 0.6 ? "partial" : "fail", `Free cash flow = ${pct(cashConversion, 0)} of net income (5 yrs)`);
  add("Consistent earnings", declines <= 2 ? "pass" : declines <= 4 ? "partial" : "fail", `${declines} down year${declines === 1 ? "" : "s"} in the last 10`);
  if (trendGrowth != null) add("Growing earnings", trendGrowth >= 0.06 ? "pass" : trendGrowth >= 0.02 ? "partial" : "fail", `Trend earnings growth ${pct(trendGrowth)}/yr`);
  const score = checks.length ? checks.reduce((s, c) => s + (c.status === "pass" ? 1 : c.status === "partial" ? 0.5 : 0), 0) / checks.length : 0;
  const grade = score >= 0.8 ? "A" : score >= 0.6 ? "B" : score >= 0.4 ? "C" : "D";

  // ---- verdict, flags, reasons
  const verdictKey: VerdictKey =
    priceToValue == null ? "unknown" :
    priceToValue < 0.7 ? "deep-value" : priceToValue < 0.9 ? "undervalued" : priceToValue <= 1.1 ? "fair" : priceToValue <= 1.3 ? "overvalued" : "very-overvalued";
  const verdict = { "deep-value": "Deep value", undervalued: "Undervalued", fair: "Fairly valued", overvalued: "Overvalued", "very-overvalued": "Significantly overvalued", unknown: "Not enough data" }[verdictKey];

  const flags: SectorAnalysis["flags"] = [];
  if (vsTrend != null && vsTrend > 1.25) flags.push({ level: "warn", text: `Earnings are ${pct(vsTrend - 1, 0)} above their 10-yr trend — profits may be near a cyclical peak, so a low P/E can be a value trap.` });
  if (vsTrend != null && vsTrend < 0.8) flags.push({ level: "info", text: `Earnings are ${pct(1 - vsTrend, 0)} below trend — possibly a cyclical trough; the valuation assumes a recovery toward trend.` });
  if (trendGrowth != null && trendGrowth < 0) flags.push({ level: "warn", text: "The 10-yr earnings trend is declining." });
  const roeRecent = mean(roeBy.slice(-3).filter((x): x is number => x != null));
  const roePrior = mean(roeBy.slice(-10, -3).filter((x): x is number => x != null));
  if (roeRecent != null && roePrior != null && roePrior > 0 && roeRecent < roePrior * 0.75) flags.push({ level: "warn", text: `Returns on equity are deteriorating (${pct(roeRecent)} lately vs ${pct(roePrior)} before).` });
  if (fairValue && fairValue.high / fairValue.low > 1.6) flags.push({ level: "info", text: "The three valuation methods disagree widely — treat the fair value as a broad range." });
  if (!rates.live) flags.push({ level: "warn", text: `Live 10-yr Treasury yield unavailable — using a ${pct(DEFAULT_Y10)} default and skipping the rate-adjusted method, so this valuation is less reliable.` });
  if (def.id === "DIA") flags.push({ level: "info", text: "The Dow is price-weighted; this values its 30 companies as a combined (market-cap) business." });
  if (def.id === "XLC") flags.push({ level: "info", text: "Sector created in 2018; earlier years are reconstructed from today's members." });
  if (ffo) flags.push({ level: "info", text: "REITs are valued on FFO (net income + depreciation), the industry's standard earnings measure." });

  const reasons: string[] = [];
  if (priceToValue != null && fairValue) {
    reasons.push(
      priceToValue < 1
        ? `You pay about ${Math.round(priceToValue * 100)}¢ for each $1 of estimated value — a ${pct(1 - priceToValue, 0)} discount.`
        : `You pay about $${priceToValue.toFixed(2)} for each $1 of estimated value — a ${pct(priceToValue - 1, 0)} premium.`,
    );
  }
  if (current && medianPE) {
    reasons.push(
      `P/E is ${current.pe.toFixed(1)} vs a 10-yr median of ${medianPE.toFixed(1)}${pePercentile != null ? ` — ${rankText(pePercentile, peHist.length)}` : ""}.`,
    );
  }
  if (trendGrowth != null) {
    reasons.push(`Earnings have grown ~${pct(trendGrowth)}/yr over the decade${lastRow?.growth != null ? `; last full year ${lastRow.growth >= 0 ? "+" : ""}${pct(lastRow.growth)}` : ""}${ttmGrowth != null ? `, trailing 12 months ${ttmGrowth >= 0 ? "+" : ""}${pct(ttmGrowth)}` : ""}.`);
  }
  if (current && fairEarnings) {
    const ey = fairEarnings.normalized / current.marketCap;
    reasons.push(`Normalized earnings yield is ${pct(ey)} vs ${pct(rates.now, 2)} on 10-yr Treasuries — ${ey > rates.now ? "stocks out-earn bonds" : "bonds currently out-yield this index's earnings"} (interest rates act like gravity on valuations).`);
  }
  reasons.push(`Quality grade ${grade}: ${checks.filter((c) => c.status === "pass").map((c) => c.label.toLowerCase()).join(", ") || "few quality checks passed"}.`);

  const peYears = peHist.length;
  const confidence: SectorAnalysis["confidence"] =
    covNow < 0.6 || peYears < 6 || methods.length < 2 ? "low" :
    covNow >= 0.8 && peYears >= 9 && (!fairValue || fairValue.high / fairValue.low <= 1.6) ? "high" : "medium";
  // Buy zone demands a margin of safety the methods broadly agree on (high ÷ low ≤ 2).
  const buyZone = priceToValue != null && priceToValue <= 0.9 && grade !== "D" && !flags.some((f) => f.level === "warn") && confidence !== "low" && (!fairValue || fairValue.high / fairValue.low <= 2);

  const etfInfo = (s: string, recommended: boolean): EtfInfo => {
    const q = quotes.get(s);
    return { symbol: s, name: q?.name ?? s, price: q?.price ?? null, expenseRatio: q?.er ?? null, aum: q?.aum ?? null, dollarVolume: q?.dollarVol ?? null, recommended };
  };
  const etf = etfInfo(def.etf, true);

  return {
    id: def.id, name: def.name, kind: def.kind, blurb: def.blurb,
    country: "US", currency: "USD", unit: "aggregate", method: "Bottom-up: SEC filings of every member (12 yrs)",
    anchor: { source: anchorScale != null ? "world-pe" : "bottom-up", scale: round(anchorScale, 3), bottomUpMedian: round(bottomUpMedian, 1), trendSource: useLevel ? "index-level" : "bottom-up" },
    etf, alternatives: def.alts.map((s) => etfInfo(s, false)),
    constituents: weightByCik.size,
    coverage: round(covNow, 2) ?? 0,
    holdingsAsOf: h.asOf,
    current: current && { marketCap: current.marketCap, earningsTTM: current.earningsTTM, pe: round(current.pe, 1)!, earningsYield: round(current.earningsYield, 4)! },
    history,
    stats: {
      medianPE: round(medianPE, 1), avgPE: round(mean(peHist), 1), minPE: peHist.length ? Math.min(...peHist) : null, maxPE: peHist.length ? Math.max(...peHist) : null,
      pePercentile: round(pePercentile, 2), peYears,
      cagr10: round(cagr10, 4), trendGrowth: round(trendGrowth, 4), trendR2: round(fit?.r2, 2), lastYoY: lastRow?.growth ?? null, ttmGrowth: round(ttmGrowth, 4),
    },
    fairEarnings,
    methods: methods.map((m) => ({ ...m, impliedPE: round(m.impliedPE, 1)! })),
    fairValue: fairValue && { ...fairValue, fairPE: round(fairValue.fairPE, 1)! },
    priceToValue: round(priceToValue, 3),
    discount: priceToValue != null ? round(1 - priceToValue, 3) : null,
    centsPerDollar: priceToValue != null ? Math.round(priceToValue * 100) : null,
    etfFairPrice: priceToValue && etf.price ? round(etf.price / priceToValue, 2) : null,
    verdict, verdictKey, buyZone, reasons, flags,
    quality: { grade, score: round(score, 2)!, roe: round(roeBy[roeBy.length - 1], 4), roeAvg: round(roeAvg, 4), netMargin: round(marginAvg, 4), cashConversion: round(cashConversion, 3), checks },
    rates: { treasury10y: rates.now, erp: ERP, discountRate, live: rates.live },
    confidence,
    dataAsOf: { fundamentalsThrough: last, prices: new Date(pricesAt).toISOString(), refreshedAt: new Date(meta.refreshedAt).toISOString() },
    disclaimer: DISCLAIMER,
  };
}

export function summarize(a: SectorAnalysis): SectorSummary {
  return {
    id: a.id, name: a.name, kind: a.kind, country: a.country ?? "US", etf: a.etf.symbol, etfPrice: a.etf.price, expenseRatio: a.etf.expenseRatio,
    pe: a.current?.pe ?? null, medianPE: a.stats.medianPE, priceToValue: a.priceToValue, centsPerDollar: a.centsPerDollar, discount: a.discount,
    verdict: a.verdict, verdictKey: a.verdictKey, grade: a.quality.grade, trendGrowth: a.stats.trendGrowth, confidence: a.confidence,
    buyZone: a.buyZone, flags: a.flags.filter((f) => f.level === "warn").length,
    caveat: (a.flags.find((f) => f.level === "warn") ?? a.flags.find((f) => /disagree|trough/.test(f.text)))?.text,
    xcheck: a.crossCheck?.status,
  };
}

// Plain-text block for chat grounding and MCP.
export function sectorToContext(a: SectorAnalysis): string {
  const fv = a.fairValue;
  const lines = [
    `INDEX VALUATION — ${a.name}${a.country ? ` (${a.country})` : ""} (ETF ${a.etf.symbol}${a.etf.expenseRatio != null ? `, ${a.etf.expenseRatio}% fee` : ""}): ${a.verdict}${
      a.priceToValue != null ? (a.currency && a.currency !== "USD" ? `, paying ${a.priceToValue.toFixed(2)} ${a.currency} per 1 ${a.currency} of fair value` : `, ~${a.centsPerDollar}¢ per $1 of fair value`) : ""
    } (confidence ${a.confidence}).`,
    a.unit === "index" && a.indexLevel != null && a.fairIndexLevel != null ? `  Index level ${Math.round(a.indexLevel)} vs fair level ≈ ${Math.round(a.fairIndexLevel)} (${a.bondLabel ?? "local bond"} ${(a.rates.treasury10y * 100).toFixed(2)}%).` : "",
    a.current ? `  P/E ${a.current.pe} vs 10-yr median ${a.stats.medianPE ?? "?"} (range ${a.stats.minPE ?? "?"}–${a.stats.maxPE ?? "?"}); earnings trend growth ${pct(a.stats.trendGrowth)}/yr.` : "",
    fv ? `  Fair P/E ${fv.fairPE} (methods: ${a.methods.map((m) => `${m.label} ${m.impliedPE}x`).join(", ")})${a.etfFairPrice != null ? `; ${a.etf.symbol} fair-value equivalent ≈ ${a.etfFairPrice} vs ${a.etf.price}` : ""}.` : "",
    `  Quality ${a.quality.grade}. Why: ${a.reasons.join(" ")}`,
    a.flags.length ? `  Flags: ${a.flags.map((f) => f.text).join(" ")}` : "",
    a.crossCheck ? `  Independent cross-check (${a.crossCheck.status}): ${a.crossCheck.summary} ${a.crossCheck.checks.map((c) => `${c.source} ${c.metric}: ours ${c.ours} vs theirs ${c.theirs} (${c.status})`).join("; ")}.` : "",
    a.track?.length ? `  Backtested track record: ${a.track.map((t) => `${t.year}: ${t.pv.toFixed(2)} → next 5y ${t.r5 != null ? (t.r5 * 100).toFixed(1) + "%/yr" : "n/a"}`).join("; ")}.` : "",
  ];
  return lines.filter(Boolean).join("\n");
}
