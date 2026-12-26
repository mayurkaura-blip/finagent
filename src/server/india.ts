// Indian market module — Nifty 50, Sensex, Bank Nifty, NSE stocks.
// All data sourced from Yahoo Finance (same free, keyless endpoint used for
// US markets). Indian stocks use the .NS suffix; indices use ^ prefix.
// No new APIs, no new API keys, no new infrastructure.

import { getChart } from "./market";
import type { Quote, AssetType } from "./types";

// ---------------------------------------------------------------- IST helpers
// Indian Standard Time = UTC + 5h30m (no DST — fixed offset year-round).
export const IST_OFFSET_MS = 5.5 * 3600_000;
export function toIST(epochMs: number): Date { return new Date(epochMs + IST_OFFSET_MS); }
export function istMins(epochMs: number): number {
  const d = toIST(epochMs);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}
export function istDateStr(epochMs: number): string {
  const d = toIST(epochMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
export function istLabel(minsFromMidnight: number): string {
  const h = Math.floor(minsFromMidnight / 60);
  const m = minsFromMidnight % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} IST`;
}

// NSE trading hours (all in IST minutes from midnight)
export const NSE_OPEN  = 9 * 60 + 15;    // 9:15 AM IST
export const NSE_CLOSE = 15 * 60 + 30;   // 3:30 PM IST
export const NSE_OR_BARS = 3;            // 15-min range = 3 × 5-min bars (9:15, 9:20, 9:25)
export const NSE_NO_ENTRY_AFTER = 14 * 60 + 45;  // 2:45 PM IST
export const NSE_FLAT_BY = 15 * 60 + 15; // 3:15 PM IST

// NSE holidays 2026-2027 (approximate — official list at nseindia.com)
const NSE_HOLIDAYS = new Set([
  "2026-01-26","2026-02-19","2026-03-25","2026-04-02","2026-04-14",
  "2026-04-15","2026-05-01","2026-06-19","2026-08-15","2026-10-02",
  "2026-10-20","2026-11-04","2026-11-05","2026-12-25",
  "2027-01-26","2027-03-19","2027-04-01","2027-04-14",
  "2027-05-14","2027-06-29","2027-08-15","2027-10-02",
]);

export function isNSEDay(epochMs: number): boolean {
  const d = toIST(epochMs);
  const dow = d.getUTCDay();
  return dow !== 0 && dow !== 6 && !NSE_HOLIDAYS.has(istDateStr(epochMs));
}

// ---------------------------------------------------------------- index universe
export interface IndiaIndex {
  symbol: string;   // Yahoo symbol (^NSEI etc.)
  label: string;
  short: string;
}

export const INDIA_INDICES: IndiaIndex[] = [
  { symbol: "^NSEI",    label: "Nifty 50",    short: "NIFTY" },
  { symbol: "^BSESN",   label: "Sensex",      short: "SENSEX" },
  { symbol: "^NSEBANK", label: "Bank Nifty",  short: "BANKNIFTY" },
  { symbol: "^CNXIT",   label: "Nifty IT",    short: "NIFTYIT" },
];

// ---------------------------------------------------------------- Nifty 50 universe
// Top 20 liquid Nifty 50 constituents — a balanced cross-sector selection.
export const NIFTY50_UNIVERSE = [
  "RELIANCE.NS", "TCS.NS",        "INFY.NS",      "HDFCBANK.NS",
  "ICICIBANK.NS","BHARTIARTL.NS", "SBIN.NS",      "LT.NS",
  "HINDUNILVR.NS","KOTAKBANK.NS", "ITC.NS",       "AXISBANK.NS",
  "MARUTI.NS",   "SUNPHARMA.NS", "TITAN.NS",      "WIPRO.NS",
  "BAJFINANCE.NS","HCLTECH.NS",  "ASIANPAINT.NS","POWERGRID.NS",
];

// ---------------------------------------------------------------- BSE Sensex universe
// All 30 BSE Sensex constituents, priced on BSE (.BO). Reflects the Dec 21, 2026
// reconstitution (Shriram Finance in, Trent out). Reviewed each June/December.
export const SENSEX30_UNIVERSE = [
  "HDFCBANK.BO",  "ICICIBANK.BO", "RELIANCE.BO",  "BHARTIARTL.BO", "LT.BO",
  "SBIN.BO",      "INFY.BO",      "AXISBANK.BO",  "KOTAKBANK.BO",  "M&M.BO",
  "ITC.BO",       "BAJFINANCE.BO","ETERNAL.BO",   "TCS.BO",        "SUNPHARMA.BO",
  "HINDUNILVR.BO","TITAN.BO",     "MARUTI.BO",    "NTPC.BO",       "HCLTECH.BO",
  "ULTRACEMCO.BO","BEL.BO",       "ADANIPORTS.BO","TATASTEEL.BO",  "POWERGRID.BO",
  "INDIGO.BO",    "TECHM.BO",     "ASIANPAINT.BO","SHRIRAMFIN.BO", "BAJAJFINSV.BO",
];

export type IndiaScreenerIndex = "nifty" | "sensex";
const SCREENER_UNIVERSE: Record<IndiaScreenerIndex, string[]> = {
  nifty: NIFTY50_UNIVERSE,
  sensex: SENSEX30_UNIVERSE,
};

// ---------------------------------------------------------------- cache
interface Entry<T> { v: T; exp: number }
const cache = new Map<string, Entry<unknown>>();
function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.v as T);
  return fn().then(v => { cache.set(key, { v, exp: Date.now() + ttl }); return v; });
}

// ---------------------------------------------------------------- index snapshot
export interface IndiaIndexQuote {
  symbol: string;
  label: string;
  short: string;
  price: number | null;
  changePct: number | null;
  asOf: string;
}

export async function getIndiaIndices(): Promise<{ indices: IndiaIndexQuote[]; asOf: string; marketOpen: boolean }> {
  const nowMs = Date.now();
  const mins = istMins(nowMs);
  const marketOpen = isNSEDay(nowMs) && mins >= NSE_OPEN && mins < NSE_CLOSE;
  const ttl = marketOpen ? 60_000 : 10 * 60_000;

  return cached("india-indices", ttl, async () => {
    const results = await Promise.allSettled(
      INDIA_INDICES.map(async (idx) => {
        try {
          const chart = await getChart(idx.symbol, "5d");
          return {
            symbol: idx.symbol,
            label: idx.label,
            short: idx.short,
            price: chart.quote.price,
            changePct: chart.quote.changePct,
            asOf: chart.quote.asOf,
          } as IndiaIndexQuote;
        } catch {
          return { symbol: idx.symbol, label: idx.label, short: idx.short, price: null, changePct: null, asOf: new Date().toISOString() };
        }
      })
    );
    return {
      indices: results.map(r => r.status === "fulfilled" ? r.value : { symbol: "?", label: "?", short: "?", price: null, changePct: null, asOf: new Date().toISOString() }),
      asOf: new Date().toISOString(),
      marketOpen,
    };
  });
}

// ---------------------------------------------------------------- Nifty 50 movers (for top-level index widget)
export interface NiftyMover {
  symbol: string;
  name: string;
  price: number | null;
  changePct: number | null;
}

export async function getNifty50Movers(): Promise<{ movers: NiftyMover[]; asOf: string }> {
  return cached("nifty50-movers", 5 * 60_000, async () => {
    const results = await Promise.allSettled(
      NIFTY50_UNIVERSE.slice(0, 10).map(async (sym) => {
        const chart = await getChart(sym, "5d");
        return {
          symbol: sym.replace(".NS", ""),
          name: chart.quote.name,
          price: chart.quote.price,
          changePct: chart.quote.changePct,
        } as NiftyMover;
      })
    );
    const movers: NiftyMover[] = results
      .filter(r => r.status === "fulfilled")
      .map(r => (r as PromiseFulfilledResult<NiftyMover>).value)
      .filter(m => m.changePct != null)
      .sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0));
    return { movers, asOf: new Date().toISOString() };
  });
}

// ---------------------------------------------------------------- Nifty 50 / Sensex 30 screener
// Full technical analysis for every stock in the universe — same kind of data
// the US Value Picks table shows, but sourced from Yahoo Finance (no SEC required).
// Fundamental (Buffett) scorecard is unavailable: Indian companies file with SEBI,
// not the SEC, so the EDGAR-based scorecard has no data for them.
import { analyzeSymbol } from "./analyze";

export interface NiftyScreenerRow {
  symbol: string;       // display (e.g. RELIANCE)
  yahooSymbol: string;  // e.g. RELIANCE.NS / RELIANCE.BO
  name: string;
  price: number | null;
  changePct: number | null;
  trend: "up" | "down" | "sideways";
  rsi14: number | null;
  macdBull: boolean | null;
  stance: string;       // accumulate | hold | watch | reduce | avoid
  conviction: string;   // low | medium | high
  entry: number | null;
  stop: number | null;
  target: number | null;
  support: number | null;
  resistance: number | null;
}

const STANCE_ORDER: Record<string, number> = {
  accumulate: 0, hold: 1, watch: 2, reduce: 3, avoid: 4
};

export async function getIndiaScreener(
  index: IndiaScreenerIndex = "nifty",
): Promise<{ index: IndiaScreenerIndex; rows: NiftyScreenerRow[]; asOf: string }> {
  return cached(`india-screener:${index}`, 10 * 60_000, async () => {
    const rows: NiftyScreenerRow[] = [];
    const universe = SCREENER_UNIVERSE[index];
    // Small batches keep us under CPU + Yahoo rate limits while cutting load time.
    for (let i = 0; i < universe.length; i += 4) {
      await Promise.all(universe.slice(i, i + 4).map(analyzeRow));
    }
    async function analyzeRow(yahooSym: string) {
      try {
        const analysis = await analyzeSymbol(yahooSym);
        const { quote: q, technicals: t, targets: tg } = analysis;
        rows.push({
          symbol: yahooSym.replace(/\.(NS|BO)$/, ""),
          yahooSymbol: yahooSym,
          name: q.name,
          price: q.price,
          changePct: q.changePct,
          trend: t.trend,
          rsi14: t.rsi14,
          macdBull: t.macd != null && t.macdSignal != null ? t.macd > t.macdSignal : null,
          stance: tg.stance,
          conviction: tg.conviction,
          entry: tg.shortTerm.entry,
          stop: tg.shortTerm.stop,
          target: tg.shortTerm.target,
          support: t.support,
          resistance: t.resistance,
        });
      } catch { /* skip failures silently */ }
    }
    const pos = (r: NiftyScreenerRow) => universe.indexOf(r.yahooSymbol);
    rows.sort((a, b) => (STANCE_ORDER[a.stance] ?? 9) - (STANCE_ORDER[b.stance] ?? 9) || pos(a) - pos(b));
    return { index, rows, asOf: new Date().toISOString() };
  });
}

// ---------------------------------------------------------------- market status
export function indiaMarketStatus(epochMs: number): { open: boolean; label: string; next: string } {
  const mins = istMins(epochMs);
  const dow = toIST(epochMs).getUTCDay();
  if (!isNSEDay(epochMs)) {
    return { open: false, label: dow === 0 || dow === 6 ? "Weekend" : "Market Holiday", next: "Next trading day at 9:15 AM IST" };
  }
  if (mins < NSE_OPEN)  return { open: false, label: "Pre-market",   next: `Opens at ${istLabel(NSE_OPEN)}` };
  if (mins >= NSE_CLOSE) return { open: false, label: "Market closed", next: "Opens tomorrow at 9:15 AM IST" };
  return { open: true, label: "NSE Open", next: `Closes at ${istLabel(NSE_CLOSE)}` };
}
