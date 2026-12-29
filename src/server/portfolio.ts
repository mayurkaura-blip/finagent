// Investment Portfolio: recommended portfolios (Ray Dalio's All Weather,
// Warren Buffett's 90/10 rule, and a valuation-aware "Buffett today") plus a
// builder that analyzes any mix of stocks and ETFs:
//   • allocation → amounts and units at live prices, weighted fees
//   • backtest (monthly total returns, annual rebalancing) vs benchmarks
//   • risk contribution per holding and Dalio's four "seasons" balance
//   • Buffett lens: index valuation verdicts for ETFs, SEC scorecards for stocks
// Everything is deterministic; the chat explains it.

import { yahooFetch } from "./market";
import { yahooAuthed } from "./earnings";
import { getScorecard } from "./fundamentals";
import { engineRequest } from "./sectorContext";
import { DISCLAIMER, type Env } from "./types";

export type Market = "US" | "IN";
export type AssetClass =
  | "us-equity" | "intl-equity" | "em-equity" | "stock" | "long-treasury" | "int-treasury" | "cash" | "tips" | "agg-bond"
  | "gold" | "silver" | "commodities" | "reit" | "crypto" | "other";

export interface Holding { symbol: string; weight: number; role?: string; why?: string }
export interface Template {
  id: "all-weather" | "buffett-rule" | "buffett-today";
  name: string;
  author: string;
  tagline: string;
  philosophy: string[];
  rules: string[];
  holdings: Holding[];
  dynamic?: { code: string; id: string; note: string }; // valuation-aware reserve (replayed in the backtest)
}

// ---------------------------------------------------------------- classification
const CLASS: Record<string, AssetClass> = {
  VTI: "us-equity", VOO: "us-equity", SPY: "us-equity", IVV: "us-equity", ITOT: "us-equity", SCHB: "us-equity", QQQ: "us-equity", QQQM: "us-equity", DIA: "us-equity", VTWO: "us-equity", IWM: "us-equity",
  XLK: "us-equity", XLF: "us-equity", XLV: "us-equity", XLE: "us-equity", XLI: "us-equity", XLY: "us-equity", XLP: "us-equity", XLU: "us-equity", XLB: "us-equity", XLC: "us-equity", SOXX: "us-equity", SMH: "us-equity",
  VT: "intl-equity", VXUS: "intl-equity", VEA: "intl-equity", IEFA: "intl-equity", EFA: "intl-equity", SCHF: "intl-equity", VGK: "intl-equity", EWJ: "intl-equity", FLJP: "intl-equity", EWC: "intl-equity", EWA: "intl-equity", EWH: "intl-equity",
  VWO: "em-equity", IEMG: "em-equity", EEM: "em-equity", INDA: "em-equity", FLIN: "em-equity", MCHI: "em-equity", FXI: "em-equity", ASHR: "em-equity", EWY: "em-equity", FLKR: "em-equity", EWT: "em-equity", EWZ: "em-equity",
  TLT: "long-treasury", VGLT: "long-treasury", SPTL: "long-treasury", EDV: "long-treasury", ZROZ: "long-treasury",
  IEF: "int-treasury", VGIT: "int-treasury", SCHR: "int-treasury", GOVT: "int-treasury",
  SGOV: "cash", BIL: "cash", SHV: "cash", USFR: "cash", BILS: "cash",
  SCHP: "tips", TIP: "tips", VTIP: "tips", STIP: "tips",
  AGG: "agg-bond", BND: "agg-bond",
  GLD: "gold", GLDM: "gold", IAU: "gold", IAUM: "gold", SLV: "silver",
  PDBC: "commodities", DBC: "commodities", BCI: "commodities", CMDY: "commodities", GSG: "commodities",
  VNQ: "reit", XLRE: "reit", SCHH: "reit",
  IBIT: "crypto", BITB: "crypto", FBTC: "crypto", "BTC-USD": "crypto", "ETH-USD": "crypto",
  "NIFTYBEES.NS": "em-equity", "JUNIORBEES.NS": "em-equity", "BANKBEES.NS": "em-equity", "MID150BEES.NS": "em-equity", "ITBEES.NS": "em-equity",
  "MON100.NS": "us-equity", "GOLDBEES.NS": "gold", "SILVERBEES.NS": "silver",
  "LTGILTBEES.NS": "long-treasury", "GILT5YBEES.NS": "int-treasury", "LIQUIDBEES.NS": "cash",
};

// Which of Dalio's four economic "seasons" each asset class tends to do well in.
const SEASONS = ["Rising growth", "Falling growth", "Rising inflation", "Falling inflation"] as const;
const SEASON_OF: Record<AssetClass, number[]> = {
  "us-equity": [0, 3], "intl-equity": [0, 3], "em-equity": [0, 2], stock: [0, 3],
  "long-treasury": [1, 3], "int-treasury": [1, 3], "agg-bond": [1, 3], tips: [1, 2], cash: [],
  gold: [1, 2], silver: [0, 2], commodities: [0, 2], reit: [0, 2], crypto: [0], other: [0, 3],
};
const CLASS_LABEL: Record<AssetClass, string> = {
  "us-equity": "US stocks (fund)", "intl-equity": "International stocks", "em-equity": "Emerging-market stocks", stock: "Individual stock",
  "long-treasury": "Long-term government bonds", "int-treasury": "Intermediate government bonds", cash: "Cash / T-bills", tips: "Inflation-linked bonds",
  "agg-bond": "Investment-grade bonds", gold: "Gold", silver: "Silver", commodities: "Commodities", reit: "Real estate (REITs)", crypto: "Crypto", other: "Other",
};

function classify(symbol: string, quoteType?: string, name = ""): AssetClass {
  if (CLASS[symbol]) return CLASS[symbol];
  if (quoteType === "EQUITY") return "stock";
  if (quoteType === "CRYPTOCURRENCY") return "crypto";
  const n = name.toLowerCase();
  if (/treasury|gilt|g-sec|government bond/.test(n)) return /short|0-1|0-3|1-3 month|bill|liquid/.test(n) ? "cash" : /long|20\+|25\+/.test(n) ? "long-treasury" : "int-treasury";
  if (/tips|inflation/.test(n)) return "tips";
  if (/bond|aggregate|fixed income/.test(n)) return "agg-bond";
  if (/gold/.test(n)) return "gold";
  if (/silver/.test(n)) return "silver";
  if (/commodit/.test(n)) return "commodities";
  if (/reit|real estate/.test(n)) return "reit";
  if (/emerging|india|china|nifty|brazil/.test(n)) return "em-equity";
  if (/international|developed|world|europe|japan|ex-us/.test(n)) return "intl-equity";
  return quoteType === "ETF" ? "us-equity" : "other";
}

// Longer-history funds with the same exposure, used before a fund's inception.
const PROXY: Record<string, string> = {
  VOO: "SPY", IVV: "SPY", ITOT: "VTI", SCHB: "VTI", VGLT: "TLT", SPTL: "TLT", VGIT: "IEF", SCHR: "IEF",
  GLDM: "GLD", IAUM: "GLD", IAU: "GLD", PDBC: "DBC", SGOV: "BIL", SCHP: "TIP", BND: "AGG", QQQM: "QQQ",
};
// LIQUIDBEES pays its return as extra units, which price data doesn't show; model it as cash at ~6%/yr.
const CASH_RATE: Record<string, number> = { "LIQUIDBEES.NS": 0.06 };

// ---------------------------------------------------------------- templates
const US_TEMPLATES: Template[] = [
  {
    id: "all-weather", name: "All Weather", author: "Ray Dalio (Bridgewater)",
    tagline: "Built to hold up in every economic season — balance risk, not dollars.",
    philosophy: [
      "Markets are driven by two forces — growth and inflation — each of which can surprise up or down, giving four 'seasons'.",
      "Hold assets that thrive in each season so the portfolio isn't betting on any one future. Stocks love rising growth; long bonds love falling growth and falling inflation; gold and commodities love rising inflation.",
      "Stocks are ~3× as volatile as intermediate bonds, so equal dollars would still be mostly stock risk. All Weather holds far more bonds to balance the RISK each season contributes (risk parity).",
    ],
    rules: [
      "Rebalance back to the target weights once a year (or when any sleeve drifts more than 5 percentage points).",
      "Don't change the mix based on forecasts — the point is to be ready for all four seasons.",
      "Expect lower returns than an all-stock portfolio in booms, and much smaller drawdowns in busts.",
      "This is the published retail version (Dalio to Tony Robbins, 2014); Bridgewater's institutional fund adds leverage and inflation-linked bonds.",
    ],
    holdings: [
      { symbol: "VTI", weight: 0.3, role: "Rising growth", why: "Whole US stock market — the growth engine." },
      { symbol: "VGLT", weight: 0.4, role: "Falling growth & falling inflation", why: "Long-term Treasuries rise when the economy slows and rates fall — the main recession hedge." },
      { symbol: "VGIT", weight: 0.15, role: "Falling growth (steadier)", why: "Intermediate Treasuries: smaller swings than long bonds, still a deflation hedge." },
      { symbol: "GLDM", weight: 0.075, role: "Rising inflation & crises", why: "Gold protects against inflation, currency debasement and financial stress." },
      { symbol: "PDBC", weight: 0.075, role: "Rising inflation", why: "Broad commodities (energy, metals, agriculture) rise with inflation surprises." },
    ],
  },
  {
    id: "buffett-rule", name: "Buffett's 90/10", author: "Warren Buffett (2013 letter)",
    tagline: "\"Put 10% in short-term government bonds and 90% in a very low-cost S&P 500 index fund.\"",
    philosophy: [
      "These are Buffett's instructions for the trustee of his own estate: own American business through a very low-cost S&P 500 index fund and hold it for decades.",
      "Most investors who try to pick stocks or time markets underperform after fees; a low-cost index fund owns the winners automatically.",
      "The 10% in T-bills is dry powder and peace of mind — money you never have to sell stocks to raise.",
    ],
    rules: [
      "Keep costs minimal (0.03% funds) and never sell in a panic — 'the stock market is a device for transferring money from the impatient to the patient'.",
      "Add money regularly; rebalance back to 90/10 once a year.",
      "Expect the full stock-market ride: drawdowns of 35–50% have happened and will again.",
    ],
    holdings: [
      { symbol: "VOO", weight: 0.9, role: "Ownership of US business", why: "The 500 largest US companies at a 0.03% fee — Buffett's recommendation." },
      { symbol: "SGOV", weight: 0.1, role: "Short-term government bonds", why: "0–3 month T-bills: earns the cash rate with almost no price risk." },
    ],
  },
];

const IN_TEMPLATES: Template[] = [
  {
    ...US_TEMPLATES[0],
    rules: [...US_TEMPLATES[0].rules.slice(0, 3), "India version: Nifty 50 for growth, long and 5-yr government-bond (gilt) ETFs for deflation, gold and silver for inflation — India has no liquid broad-commodity ETF, so silver stands in for commodities."],
    holdings: [
      { symbol: "NIFTYBEES.NS", weight: 0.3, role: "Rising growth", why: "Nifty 50 at a 0.04% fee — India's growth engine." },
      { symbol: "LTGILTBEES.NS", weight: 0.4, role: "Falling growth & falling inflation", why: "Long-dated Indian government bonds rise when RBI cuts rates in a slowdown." },
      { symbol: "GILT5YBEES.NS", weight: 0.15, role: "Falling growth (steadier)", why: "5-year G-Sec: smaller swings than long gilts." },
      { symbol: "GOLDBEES.NS", weight: 0.075, role: "Rising inflation & crises", why: "Gold in rupees also hedges rupee depreciation." },
      { symbol: "SILVERBEES.NS", weight: 0.075, role: "Rising inflation", why: "Silver as the commodities sleeve (industrial + precious metal)." },
    ],
  },
  {
    ...US_TEMPLATES[1],
    rules: [...US_TEMPLATES[1].rules, "India version: Nifty 50 index fund/ETF for the 90% and a liquid (overnight-rate) ETF for the 10%."],
    holdings: [
      { symbol: "NIFTYBEES.NS", weight: 0.9, role: "Ownership of Indian business", why: "Nifty 50 at a 0.04% fee — the Indian equivalent of Buffett's S&P 500 advice." },
      { symbol: "LIQUIDBEES.NS", weight: 0.1, role: "Short-term government money", why: "Overnight-rate liquid ETF — the T-bill equivalent." },
    ],
  },
];

// "Buffett today": FinAgent's interpretation of how Buffett behaves — keep a
// larger T-bill reserve when the market is expensive (as Berkshire does), and
// tilt a little toward quality sectors trading below fair value.
export const reserveFor = (pv: number | null) => (pv == null ? 0.1 : Math.min(0.4, Math.max(0.1, 0.1 + (pv - 1) * 0.5)));

// ---------------------------------------------------------------- price data
interface Series { months: number[]; tr: number[]; currency: string; first: number }
// Month key; +12h so bars stamped at local midnight (e.g. IST = 18:30 UTC the day before) land in the right month.
const mk = (t: number) => { const d = new Date(t * 1000 + 12 * 3600_000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
const seriesCache = new Map<string, { at: number; s: Series | null }>();

async function monthly(symbol: string): Promise<Series | null> {
  const hit = seriesCache.get(symbol);
  // Good data is reused for 12h; failures (often a transient Yahoo 429) only for 10 minutes.
  if (hit && Date.now() - hit.at < (hit.s ? 12 * 3600_000 : 10 * 60_000)) return hit.s;
  let s: Series | null = null;
  try {
    // Explicit window from 2000: with range=max Yahoo silently downgrades long histories (e.g. KO, AAPL) to quarterly bars.
    const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1mo&period1=946684800&period2=${Math.floor(Date.now() / 1000)}&events=div,split`;
    const j = await yahooFetch(path).catch(() => yahooAuthed(path)); // cookie+crumb route when the anonymous one is throttled
    const r = j?.chart?.result?.[0];
    const ts: number[] = r?.timestamp ?? [];
    const adj: (number | null)[] = r?.indicators?.adjclose?.[0]?.adjclose ?? r?.indicators?.quote?.[0]?.close ?? [];
    const byMonth = new Map<number, number>();
    ts.forEach((t, i) => { const v = adj[i]; if (v != null && v > 0) byMonth.set(mk(t), v); }); // last value per month wins
    const months = [...byMonth.keys()].sort((a, b) => a - b);
    if (months.length >= 3) s = { months, tr: months.map((m) => byMonth.get(m)!), currency: r?.meta?.currency ?? "USD", first: months[0] };
  } catch {
    s = null;
  }
  seriesCache.set(symbol, { at: Date.now(), s });
  return s;
}

interface LiveQuote { price: number; er: number | null; name: string; quoteType: string; currency: string; aum: number | null }
async function liveQuotes(symbols: string[]): Promise<Record<string, LiveQuote>> {
  const out: Record<string, LiveQuote> = {};
  if (!symbols.length) return out;
  try {
    const j = await yahooAuthed(`/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(","))}&fields=regularMarketPrice,netExpenseRatio,netAssets,shortName,longName,quoteType,currency`);
    for (const q of j?.quoteResponse?.result ?? []) {
      if (q.regularMarketPrice) out[q.symbol] = { price: q.regularMarketPrice, er: q.netExpenseRatio ?? null, name: q.longName || q.shortName || q.symbol, quoteType: q.quoteType ?? "", currency: q.currency ?? "USD", aum: q.netAssets ?? null };
    }
  } catch {
    /* prices are best-effort; the analysis still runs on history */
  }
  return out;
}

// ---------------------------------------------------------------- simulation
interface Metrics {
  start: string; end: string; years: number;
  cagr: number; vol: number; sharpe: number | null; maxDD: number; maxDDPeriod: string; worstYear: { year: number; r: number }; bestYear: { year: number; r: number };
  worst12m: number; stress: { label: string; r: number | null }[]; yearly: { year: number; r: number }[]; growth: { year: number; value: number }[];
}
const ym = (m: number) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;

function simulate(rets: number[][], months: number[], weightsFor: (year: number) => number[], rf: number[]): Metrics {
  // rets[t][i] = return of asset i in month t (months[t]); annual rebalancing each January.
  let w = weightsFor(Math.floor(months[0] / 12));
  let value = 1;
  const port: number[] = [], path: number[] = [1];
  for (let t = 0; t < months.length; t++) {
    if (t > 0 && months[t] % 12 === 0) w = weightsFor(Math.floor(months[t] / 12));
    const gross = w.map((wi, i) => wi * (1 + rets[t][i]));
    const total = gross.reduce((a, b) => a + b, 0);
    port.push(total - 1);
    value *= total;
    path.push(value);
    w = gross.map((g) => g / total); // drift until the next rebalance
  }
  const n = port.length, yrs = n / 12;
  const cagr = value ** (1 / yrs) - 1;
  const mean = port.reduce((a, b) => a + b, 0) / n;
  const vol = Math.sqrt(port.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1)) * Math.sqrt(12);
  const ex = port.map((r, i) => r - (rf[i] ?? 0));
  const exMean = ex.reduce((a, b) => a + b, 0) / n;
  const exSd = Math.sqrt(ex.reduce((s, r) => s + (r - exMean) ** 2, 0) / (n - 1));
  let peak = 1, peakAt = 0, maxDD = 0, ddFrom = 0, ddTo = 0;
  path.forEach((v, i) => { if (v > peak) { peak = v; peakAt = i; } const dd = v / peak - 1; if (dd < maxDD) { maxDD = dd; ddFrom = peakAt; ddTo = i; } });
  const yearly: { year: number; r: number }[] = [];
  const growth: { year: number; value: number }[] = [];
  let acc = 1, curY = Math.floor(months[0] / 12);
  for (let t = 0; t < n; t++) {
    const y = Math.floor(months[t] / 12);
    if (y !== curY) { yearly.push({ year: curY, r: acc - 1 }); acc = 1; curY = y; }
    acc *= 1 + port[t];
    if (t === n - 1 || Math.floor(months[t + 1] / 12) !== y) growth.push({ year: y, value: Math.round(path[t + 1] * 10000) });
  }
  yearly.push({ year: curY, r: acc - 1 });
  const full = yearly.filter((y) => y.year > Math.floor(months[0] / 12) || months[0] % 12 === 0);
  let worst12 = Infinity;
  for (let t = 12; t < path.length; t++) worst12 = Math.min(worst12, path[t] / path[t - 12] - 1);
  const yr = (y: number) => full.find((x) => x.year === y)?.r ?? null;
  const covid = (() => { const a = months.indexOf(2020 * 12 + 1), b = months.indexOf(2020 * 12 + 2); return a > 0 && b > 0 ? path[b + 1] / path[a] - 1 : null; })();
  const byR = [...full].sort((a, b) => a.r - b.r);
  return {
    start: ym(months[0]), end: ym(months[n - 1]), years: Math.round(yrs * 10) / 10,
    cagr, vol, sharpe: exSd > 0 ? (exMean / exSd) * Math.sqrt(12) : null, maxDD,
    maxDDPeriod: `${ym(months[Math.max(0, ddFrom - 1)])} → ${ym(months[Math.max(0, ddTo - 1)])}`,
    worstYear: byR[0] ?? { year: 0, r: 0 }, bestYear: byR[byR.length - 1] ?? { year: 0, r: 0 },
    worst12m: isFinite(worst12) ? worst12 : 0,
    stress: [
      { label: "2008 financial crisis", r: yr(2008) },
      { label: "Feb–Mar 2020 COVID crash", r: covid },
      { label: "2022 inflation & rate shock", r: yr(2022) },
    ],
    yearly: full, growth,
  };
}

// Align monthly total-return series (with proxies before inception) on a common window.
async function buildReturns(symbols: string[], base: string): Promise<{ months: number[]; rets: number[][]; notes: string[]; rf: number[] } | null> {
  const notes: string[] = [];
  const isInr = (x: string) => /\.(NS|BO)$/.test(x);
  const needFx = symbols.some((x) => isInr(x) !== (base === "INR"));
  const need = [...new Set([...symbols, ...symbols.map((x) => PROXY[x]).filter(Boolean), base === "USD" ? "BIL" : "", needFx ? "INR=X" : ""].filter(Boolean))];
  const data = new Map<string, Series | null>(await Promise.all(need.map(async (s) => [s, await monthly(s)] as [string, Series | null])));
  const retMap = (s: Series) => { const m = new Map<number, number>(); for (let i = 1; i < s.months.length; i++) if (s.months[i] === s.months[i - 1] + 1) m.set(s.months[i], s.tr[i] / s.tr[i - 1] - 1); return m; };
  const fx = data.get("INR=X");
  const fxRet = fx ? retMap(fx) : null; // USDINR change
  const perAsset: Map<number, number>[] = [];
  for (const s of symbols) {
    const own = data.get(s);
    if (CASH_RATE[s] != null) { perAsset.push(new Map()); continue; }
    if (!own) return null;
    const m = retMap(own);
    const px = PROXY[s] ? data.get(PROXY[s]) : null;
    if (px && px.first < own.first) {
      for (const [k, v] of retMap(px)) if (!m.has(k) && k < own.first + 1) m.set(k, v);
      notes.push(`${s} history before ${ym(own.first)} uses ${PROXY[s]} (same exposure, longer record).`);
    }
    // Currency conversion into the base currency.
    const ccy = own.currency === "INR" ? "INR" : "USD";
    if (ccy !== base && fxRet) {
      for (const [k, v] of m) {
        const f = fxRet.get(k);
        if (f == null) { m.delete(k); continue; }
        m.set(k, base === "USD" ? (1 + v) / (1 + f) - 1 : (1 + v) * (1 + f) - 1);
      }
      if (!notes.some((x) => x.startsWith("Mixed currencies"))) notes.push(`Mixed currencies: returns converted to ${base} with the USD/INR rate.`);
    }
    perAsset.push(m);
  }
  const keyed = perAsset.filter((m, i) => CASH_RATE[symbols[i]] == null);
  if (!keyed.length) return null;
  const start = Math.max(...keyed.map((m) => Math.min(...m.keys())));
  const end = Math.min(...keyed.map((m) => Math.max(...m.keys())));
  const months: number[] = [];
  for (let k = start; k <= end; k++) if (keyed.every((m) => m.has(k))) months.push(k);
  if (months.length < 24) return null;
  const rets = months.map((k) => symbols.map((s, i) => (CASH_RATE[s] != null ? (1 + CASH_RATE[s]) ** (1 / 12) - 1 : perAsset[i].get(k)!)));
  for (const s of symbols) if (CASH_RATE[s] != null) notes.push(`${s} is modelled as cash earning ${(CASH_RATE[s] * 100).toFixed(0)}%/yr (it pays its return as extra units, which price data doesn't show).`);
  const bil = data.get("BIL");
  const bilR = bil ? retMap(bil) : null;
  const rf = months.map((k) => (base === "USD" ? bilR?.get(k) ?? 0 : 0.065 / 12));
  return { months, rets, notes, rf };
}

function riskContributions(rets: number[][], w: number[]): number[] {
  const n = rets.length, k = w.length;
  const mu = Array.from({ length: k }, (_, i) => rets.reduce((s, r) => s + r[i], 0) / n);
  const cov = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => rets.reduce((s, r) => s + (r[i] - mu[i]) * (r[j] - mu[j]), 0) / (n - 1)));
  const sw = cov.map((row) => row.reduce((s, c, j) => s + c * w[j], 0));
  const var_ = w.reduce((s, wi, i) => s + wi * sw[i], 0);
  return w.map((wi, i) => (var_ > 0 ? (wi * sw[i]) / var_ : 0));
}

// ---------------------------------------------------------------- analysis
export interface PortfolioAnalysis {
  market: Market; base: string; amount: number;
  holdings: {
    symbol: string; name: string; weight: number; amount: number; price: number | null; units: number | null; expenseRatio: number | null;
    assetClass: AssetClass; classLabel: string; role?: string; why?: string; riskShare: number | null;
    lens: { kind: "index" | "stock" | "none"; verdict?: string; verdictKey?: string; detail?: string; grade?: string; buyZone?: boolean };
  }[];
  weightedFee: number | null;
  backtest: Metrics | null;
  benchmarks: { name: string; metrics: Metrics }[];
  seasons: { name: string; share: number }[];
  seasonBalance: number | null; // 0–100: how evenly risk is spread across the four seasons
  insights: { level: "good" | "warn" | "info"; text: string }[];
  notes: string[];
  disclaimer: string;
}

const lookupCache: { at: number; map: Record<string, any> } = { at: 0, map: {} };
async function valuationLookup(env: Env): Promise<Record<string, any>> {
  if (Date.now() - lookupCache.at < 15 * 60_000 && Object.keys(lookupCache.map).length) return lookupCache.map;
  try {
    const r = await engineRequest(env, "/api/markets/lookup");
    if (r.status === 200) lookupCache.map = ((await r.json()) as any).bySymbol ?? {};
    lookupCache.at = Date.now();
  } catch {
    /* lens is optional */
  }
  return lookupCache.map;
}

export async function analyzePortfolio(
  env: Env, input: Holding[], amount: number, market: Market, dynamic?: Template["dynamic"],
): Promise<PortfolioAnalysis> {
  const holdings = input.filter((h) => h.weight > 0);
  const total = holdings.reduce((s, h) => s + h.weight, 0) || 1;
  const w = holdings.map((h) => h.weight / total);
  const symbols = holdings.map((h) => h.symbol);
  const base = market === "IN" ? "INR" : "USD";
  const [quotes, lookup] = await Promise.all([liveQuotes([...symbols, "INR=X"]), valuationLookup(env)]);

  // Valuation-aware weights per year (no look-ahead: year Y uses the year-end Y−1 verdict).
  let pvByYear: Record<number, number> = {};
  if (dynamic) {
    try {
      const r = await engineRequest(env, `/api/markets/pvhistory/${dynamic.code}/${dynamic.id}`);
      if (r.status === 200) pvByYear = ((await r.json()) as any).byYear ?? {};
    } catch { /* falls back to static weights */ }
  }
  const resIdx = holdings.findIndex((h) => CLASS[h.symbol] === "cash");
  const eqIdx = holdings.findIndex((h) => /us-equity|em-equity/.test(CLASS[h.symbol] ?? ""));
  const weightsFor = (year: number) => {
    if (!dynamic || resIdx < 0 || eqIdx < 0 || pvByYear[year - 1] == null) return w;
    const res = reserveFor(pvByYear[year - 1]);
    const out = [...w];
    const other = w.reduce((s, x, i) => (i === resIdx || i === eqIdx ? s : s + x), 0);
    out[resIdx] = res;
    out[eqIdx] = Math.max(0, 1 - res - other);
    return out;
  };

  const notes: string[] = [];
  let backtest: Metrics | null = null, rc: number[] | null = null;
  const benchmarks: { name: string; metrics: Metrics }[] = [];
  const built = await buildReturns(symbols, base);
  if (built) {
    notes.push(...built.notes);
    backtest = simulate(built.rets, built.months, weightsFor, built.rf);
    rc = riskContributions(built.rets, w);
    if (dynamic && Object.keys(pvByYear).length) notes.push(`The reserve was reset each January from that year-end's valuation (price ÷ fair value) — ${Object.entries(pvByYear).map(([y, v]) => `${y}: ${(v as number).toFixed(2)}`).join(", ")} — with no look-ahead.`);
    // Benchmarks over the same window.
    const benchSets: [string, string[], number[]][] = market === "IN"
      ? [["Nifty 50 (100%)", ["NIFTYBEES.NS"], [1]]]
      : [["S&P 500 (100%)", ["SPY"], [1]], ["Classic 60/40", ["SPY", "AGG"], [0.6, 0.4]]];
    for (const [name, syms, bw] of benchSets) {
      const b = await buildReturns(syms, base);
      if (!b) continue;
      const idx = b.months.map((m, t) => [m, t] as const).filter(([m]) => built.months.includes(m));
      if (idx.length < 24) continue;
      benchmarks.push({ name, metrics: simulate(idx.map(([, t]) => b.rets[t]), idx.map(([m]) => m), () => bw, idx.map(([m]) => built.rf[built.months.indexOf(m)])) });
    }
  } else {
    notes.push("Not enough overlapping price history (24+ months) to backtest this mix — allocation and valuation checks still apply.");
  }

  // Buffett lens per holding.
  const lens = await Promise.all(holdings.map(async (h) => {
    const v = lookup[h.symbol];
    if (v) return { kind: "index" as const, verdict: v.verdict, verdictKey: v.verdictKey, grade: v.grade, buyZone: v.buyZone, detail: `${v.name}: ${v.priceToValue != null ? `pays ${v.priceToValue.toFixed(2)} per 1 of fair value` : "no valuation"} (quality ${v.grade})` };
    const q = quotes[h.symbol];
    if ((q?.quoteType === "EQUITY" || !q) && !h.symbol.includes(".") && !CLASS[h.symbol]) {
      try {
        const s = await getScorecard(h.symbol, q?.price);
        if (s.covered) {
          const key = s.valuation === "undervalued" ? "undervalued" : s.valuation === "overvalued" ? "overvalued" : s.valuation === "fairly valued" ? "fair" : "unknown";
          return { kind: "stock" as const, verdict: s.valuation, verdictKey: key, grade: s.grade, buyZone: s.stance === "buy-candidate", detail: `${s.verdict}${s.marginOfSafety != null ? ` · margin of safety ${(s.marginOfSafety * 100).toFixed(0)}%` : ""}` };
        }
      } catch { /* not covered */ }
    }
    return { kind: "none" as const };
  }));

  const rows = holdings.map((h, i) => {
    const q = quotes[h.symbol];
    const cls = classify(h.symbol, q?.quoteType, q?.name);
    const fxRate = quotes["INR=X"]?.price ?? null; // INR per USD
    let px = q?.price ?? null;
    if (px != null && q && (q.currency === "INR" ? "INR" : "USD") !== base && fxRate) px = base === "USD" ? px / fxRate : px * fxRate;
    const amt = amount * w[i];
    return {
      symbol: h.symbol, name: q?.name ?? h.symbol, weight: w[i], amount: amt, price: px, units: px ? amt / px : null,
      expenseRatio: q?.quoteType === "EQUITY" ? 0 : q?.er ?? null, assetClass: cls, classLabel: CLASS_LABEL[cls], role: h.role, why: h.why,
      riskShare: rc ? rc[i] : null, lens: lens[i],
    };
  });

  // Dalio's seasons: share of portfolio risk aimed at each environment.
  const seasonRisk = [0, 0, 0, 0];
  rows.forEach((r) => {
    const s = SEASON_OF[r.assetClass];
    const share = Math.max(0, r.riskShare ?? r.weight);
    for (const k of s) seasonRisk[k] += share / s.length;
  });
  const sTot = seasonRisk.reduce((a, b) => a + b, 0) || 1;
  const seasons = SEASONS.map((name, k) => ({ name, share: seasonRisk[k] / sTot }));
  const seasonBalance = Math.round(100 * (1 - seasons.reduce((s, x) => s + Math.abs(x.share - 0.25), 0) / 1.5));

  const feeKnown = rows.filter((r) => r.expenseRatio != null);
  const weightedFee = feeKnown.length ? feeKnown.reduce((s, r) => s + r.weight * r.expenseRatio!, 0) / feeKnown.reduce((s, r) => s + r.weight, 0) : null;

  // ---- advisor insights (deterministic)
  const insights: PortfolioAnalysis["insights"] = [];
  const pct = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
  const eqRisk = rows.filter((r) => /equity|stock|crypto/.test(r.assetClass)).reduce((s, r) => s + Math.max(0, r.riskShare ?? r.weight), 0);
  const infl = rows.filter((r) => /gold|silver|commodities|tips/.test(r.assetClass)).reduce((s, r) => s + r.weight, 0);
  const defens = rows.filter((r) => /treasury|agg-bond|tips|cash/.test(r.assetClass)).reduce((s, r) => s + r.weight, 0);
  const stocks = rows.filter((r) => r.assetClass === "stock");
  const top = [...rows].sort((a, b) => b.weight - a.weight)[0];
  if (eqRisk > 0.85) insights.push({ level: "warn", text: `${pct(eqRisk)} of the portfolio's risk comes from stocks — it will behave like an all-equity portfolio in a recession. Dalio would add long Treasuries and gold to cover the "falling growth" season.` });
  if (infl < 0.05) insights.push({ level: "info", text: "Little protection against an inflation surprise (gold, commodities or inflation-linked bonds under 5%)." });
  if (defens < 0.05 && eqRisk > 0.6) insights.push({ level: "info", text: "No bonds or cash: nothing to rebalance from (or live on) during a crash. Buffett keeps T-bills for exactly this." });
  if (stocks.length && stocks.reduce((s, r) => s + r.weight, 0) > 0.5) insights.push({ level: "warn", text: `${pct(stocks.reduce((s, r) => s + r.weight, 0))} is in individual stocks. Buffett's advice for most investors is a low-cost index fund; hold single stocks only where you understand the business and have a margin of safety.` });
  if (top && top.weight > 0.25 && top.assetClass === "stock") insights.push({ level: "warn", text: `${top.symbol} is ${pct(top.weight)} of the portfolio — a single-company concentration risk.` });
  const dear = rows.filter((r) => r.lens.verdictKey === "overvalued" || r.lens.verdictKey === "very-overvalued");
  const dearW = dear.reduce((s, r) => s + r.weight, 0);
  if (dearW > 0.4) insights.push({ level: "warn", text: `${pct(dearW)} sits in holdings our valuation engine rates overvalued (${dear.map((r) => r.symbol).join(", ")}). Buffett would build these positions slowly or keep more cash until prices offer a margin of safety.` });
  const cheap = rows.filter((r) => r.lens.buyZone);
  if (cheap.length) insights.push({ level: "good", text: `In the buy zone today: ${cheap.map((r) => r.symbol).join(", ")}.` });
  if (weightedFee != null) insights.push(weightedFee > 0.4 ? { level: "warn", text: `Weighted fee ${weightedFee.toFixed(2)}%/yr — over 20 years that costs about ${pct(1 - (1 - weightedFee / 100) ** 20)} of the final value. Cheaper equivalents usually exist.` } : { level: "good", text: `Weighted fee ${weightedFee.toFixed(2)}%/yr — low cost, as both Buffett and Dalio would insist.` });
  if (backtest) {
    insights.push({ level: backtest.maxDD < -0.4 ? "warn" : "info", text: `Worst historical fall ${pct(backtest.maxDD)} (${backtest.maxDDPeriod}). Make sure you could hold through a drop like that without selling.` });
    const sp = benchmarks[0]?.metrics;
    if (sp) insights.push({ level: "info", text: `Since ${backtest.start}: ${pct(backtest.cagr, 1)}/yr vs ${pct(sp.cagr, 1)}/yr for the ${benchmarks[0].name}, with ${backtest.vol < sp.vol ? "lower" : "higher"} volatility (${pct(backtest.vol, 1)} vs ${pct(sp.vol, 1)}).` });
  }
  if (seasonBalance != null) insights.push({ level: seasonBalance >= 70 ? "good" : "info", text: `All-season balance ${seasonBalance}/100 — ${seasonBalance >= 70 ? "risk is spread across growth and inflation environments, the way Dalio intends" : `most risk is aimed at ${seasons.slice().sort((a, b) => b.share - a.share)[0].name.toLowerCase()}`}.` });
  if (backtest && stocks.length) notes.push("Hindsight warning: backtests of individual stocks you pick today flatter them — you already know they survived and grew. Index funds don't have this bias.");
  if (backtest && backtest.years < 8) notes.push(`The backtest covers only ${backtest.years} years (limited by the youngest holding) — too short to include a full cycle.`);

  return { market, base, amount, holdings: rows, weightedFee, backtest, benchmarks, seasons, seasonBalance, insights, notes, disclaimer: DISCLAIMER };
}

// ---------------------------------------------------------------- recommended portfolios
export async function recommended(env: Env, market: Market, amount: number) {
  const templates = market === "IN" ? IN_TEMPLATES : US_TEMPLATES;
  // "Buffett today" is built from the live valuation engine.
  const benchCode = market === "IN" ? "IN" : "US", benchId = market === "IN" ? "NIFTY50" : "SPY";
  let pv: number | null = null, verdict = "";
  const tilts: Holding[] = [];
  try {
    const r = await engineRequest(env, `/api/markets/${benchCode}`);
    if (r.status === 200) {
      const rows = ((await r.json()) as any).rows as any[];
      const head = rows.find((x) => x.id === benchId);
      pv = head?.priceToValue ?? null;
      verdict = head?.verdict ?? "";
      // Only buy-zone sectors: below fair value with methods that agree, decent quality, no warnings.
      for (const x of rows.filter((x) => x.kind === "sector" && x.buyZone && x.etf !== "—").slice(0, 2)) {
        tilts.push({ symbol: x.etf, weight: 0.05, role: "Value tilt (below fair value)", why: `${x.name}: ${x.verdict.toLowerCase()} at ${x.priceToValue.toFixed(2)} per 1 of fair value, quality ${x.grade}.` });
      }
    }
  } catch { /* engine optional */ }
  const reserve = reserveFor(pv);
  const core = templates[1].holdings[0], cash = templates[1].holdings[1];
  const tiltW = tilts.reduce((s, t) => s + t.weight, 0);
  const today: Template = {
    id: "buffett-today", name: "Buffett today (valuation-aware)", author: "FinAgent's interpretation of Buffett's behaviour",
    tagline: pv != null ? `The ${market === "IN" ? "Nifty 50" : "S&P 500"} is ${verdict.toLowerCase()} (${pv.toFixed(2)} per 1 of fair value) → hold a ${Math.round(reserve * 100)}% T-bill reserve, like Berkshire's cash pile.` : "Index core plus a T-bill reserve sized by valuation.",
    philosophy: [
      "Buffett doesn't time markets, but he does refuse to overpay: when stocks are expensive Berkshire lets cash build up in T-bills, and it deploys that cash when prices fall.",
      "This version keeps the low-cost index core, sizes the T-bill reserve from our valuation engine (10% when fairly valued, up to 40% when very expensive) and adds a small tilt to quality sectors trading below fair value.",
      "Not Buffett's own prescription — his written advice is the 90/10 portfolio. This shows how his valuation discipline could be applied today.",
    ],
    rules: [
      "Reserve = 10% + half of the market's premium over fair value, capped at 40% (e.g. 1.20 → 20%, 1.40 → 30%).",
      "Each January, reset the reserve from the latest valuation; move cash into the index fund in thirds as the premium shrinks.",
      "Never short or go below the 10% Buffett floor; keep tilts small (≤5% each) and only in sectors rated below fair value with decent quality.",
    ],
    holdings: [
      { ...core, weight: Math.max(0, 1 - reserve - tiltW) },
      { ...cash, weight: reserve, role: "Valuation reserve (T-bills)", why: `Sized from today's valuation: ${pv != null ? `${pv.toFixed(2)} per 1 of fair value` : "n/a"}. Deployed into the index as prices fall.` },
      ...tilts,
    ],
    dynamic: { code: market === "IN" ? "IN" : "USX", id: benchId, note: "reserve replayed from historical valuations" },
  };
  const all = [...templates, today];
  const analyses = await Promise.all(all.map((t) => analyzePortfolio(env, t.holdings, amount, market, t.id === "buffett-today" ? t.dynamic : undefined)));
  return { market, amount, portfolios: all.map((t, i) => ({ ...t, analysis: analyses[i] })), asOf: new Date().toISOString() };
}

// Compact text for chat grounding.
export function portfolioToContext(a: PortfolioAnalysis, title = "USER'S PORTFOLIO"): string {
  const p = (x: number | null | undefined, d = 1) => (x == null ? "n/a" : `${(x * 100).toFixed(d)}%`);
  const b = a.backtest;
  return [
    `${title} (${a.market}, ${a.base} ${Math.round(a.amount).toLocaleString()}):`,
    ...a.holdings.map((h) => `  - ${h.symbol} ${p(h.weight, 1)} [${h.classLabel}]${h.riskShare != null ? `, ${p(h.riskShare, 0)} of risk` : ""}${h.expenseRatio != null ? `, fee ${h.expenseRatio}%` : ""}${h.lens.verdict ? `; valuation: ${h.lens.verdict}${h.lens.grade ? ` (quality ${h.lens.grade})` : ""}` : ""}`),
    `  Weighted fee ${a.weightedFee != null ? a.weightedFee.toFixed(2) + "%" : "n/a"}; all-season balance ${a.seasonBalance}/100 (${a.seasons.map((s) => `${s.name} ${p(s.share, 0)}`).join(", ")}).`,
    b ? `  Backtest ${b.start}–${b.end}: CAGR ${p(b.cagr)}, volatility ${p(b.vol)}, Sharpe ${b.sharpe?.toFixed(2) ?? "n/a"}, max drawdown ${p(b.maxDD)} (${b.maxDDPeriod}), worst year ${b.worstYear.year} ${p(b.worstYear.r)}; ${b.stress.map((s) => `${s.label} ${p(s.r)}`).join(", ")}.` : "  No backtest (insufficient history).",
    ...a.benchmarks.map((x) => `  Benchmark ${x.name}: CAGR ${p(x.metrics.cagr)}, vol ${p(x.metrics.vol)}, max drawdown ${p(x.metrics.maxDD)}.`),
    `  Insights: ${a.insights.map((i) => i.text).join(" ")}`,
  ].join("\n");
}

// ---------------------------------------------------------------- input validation
export const clampAmount = (x: number) => (isFinite(x) && x > 0 ? Math.min(x, 1e10) : 100_000);

export function parseHoldings(raw: unknown): Holding[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > 20) return null;
  const out: Holding[] = [];
  for (const h of raw) {
    const symbol = String((h as any)?.symbol ?? "").trim().toUpperCase();
    const weight = Number((h as any)?.weight);
    if (!/^[A-Z0-9.\-=^]{1,20}$/.test(symbol) || !isFinite(weight) || weight <= 0 || weight > 100) return null;
    out.push({ symbol, weight });
  }
  return out;
}
