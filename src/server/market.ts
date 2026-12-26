// Keyless market-data layer.
//  - Equities / ETFs / indices / metals: Yahoo Finance chart API
//  - Crypto: CoinGecko
//  - Crypto Fear & Greed: alternative.me
// Module-level cache with TTL keeps us under provider rate limits.

import type { AssetType, Candle, Quote, FearGreed } from "./types";

export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// ---------------------------------------------------------------- cache
interface Entry<T> {
  v: T;
  exp: number;
}
const cache = new Map<string, Entry<unknown>>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.v as T;
  const v = await fn();
  cache.set(key, { v, exp: Date.now() + ttlMs });
  return v;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// JSON fetch with backoff retry on 429 / 5xx (handles free-tier rate limits).
async function fetchJsonRetry(
  url: string,
  headers: Record<string, string> = { Accept: "application/json" },
  tries = 3,
): Promise<any> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers });
      if (r.status === 429 || r.status >= 500) {
        lastErr = new Error(`${url} -> ${r.status}`);
        await sleep(400 * (i + 1));
        continue;
      }
      if (!r.ok) throw new Error(`${url} -> ${r.status}`);
      return await r.json();
    } catch (e) {
      lastErr = e;
      await sleep(300 * (i + 1));
    }
  }
  throw lastErr ?? new Error("fetch failed");
}

// ---------------------------------------------------------------- symbol maps
// Common crypto aliases -> CoinGecko id + display symbol.
const CRYPTO: Record<string, { id: string; sym: string; name: string }> = {
  BTC: { id: "bitcoin", sym: "BTC", name: "Bitcoin" },
  BITCOIN: { id: "bitcoin", sym: "BTC", name: "Bitcoin" },
  ETH: { id: "ethereum", sym: "ETH", name: "Ethereum" },
  ETHEREUM: { id: "ethereum", sym: "ETH", name: "Ethereum" },
  SOL: { id: "solana", sym: "SOL", name: "Solana" },
  SOLANA: { id: "solana", sym: "SOL", name: "Solana" },
  XRP: { id: "ripple", sym: "XRP", name: "XRP" },
  ADA: { id: "cardano", sym: "ADA", name: "Cardano" },
  DOGE: { id: "dogecoin", sym: "DOGE", name: "Dogecoin" },
  AVAX: { id: "avalanche-2", sym: "AVAX", name: "Avalanche" },
  LINK: { id: "chainlink", sym: "LINK", name: "Chainlink" },
  MATIC: { id: "matic-network", sym: "MATIC", name: "Polygon" },
  DOT: { id: "polkadot", sym: "DOT", name: "Polkadot" },
};

// Metals / commodities -> Yahoo futures symbol.
const COMMODITY: Record<string, { y: string; sym: string; name: string }> = {
  GOLD: { y: "GC=F", sym: "GOLD", name: "Gold (COMEX)" },
  XAU: { y: "GC=F", sym: "GOLD", name: "Gold (COMEX)" },
  XAUUSD: { y: "GC=F", sym: "GOLD", name: "Gold (COMEX)" },
  SILVER: { y: "SI=F", sym: "SILVER", name: "Silver (COMEX)" },
  XAG: { y: "SI=F", sym: "SILVER", name: "Silver (COMEX)" },
  XAGUSD: { y: "SI=F", sym: "SILVER", name: "Silver (COMEX)" },
  OIL: { y: "CL=F", sym: "OIL", name: "Crude Oil (WTI)" },
  WTI: { y: "CL=F", sym: "OIL", name: "Crude Oil (WTI)" },
  COPPER: { y: "HG=F", sym: "COPPER", name: "Copper" },
  PLATINUM: { y: "PL=F", sym: "PLATINUM", name: "Platinum" },
};

const INDEX: Record<string, { y: string; sym: string; name: string }> = {
  SP500: { y: "^GSPC", sym: "SP500", name: "S&P 500" },
  SPX: { y: "^GSPC", sym: "SP500", name: "S&P 500" },
  NASDAQ: { y: "^IXIC", sym: "NASDAQ", name: "Nasdaq Composite" },
  DOW: { y: "^DJI", sym: "DOW", name: "Dow Jones" },
  VIX: { y: "^VIX", sym: "VIX", name: "CBOE Volatility Index" },
  // Indian indices
  NIFTY: { y: "^NSEI", sym: "NIFTY", name: "Nifty 50" },
  NIFTY50: { y: "^NSEI", sym: "NIFTY", name: "Nifty 50" },
  SENSEX: { y: "^BSESN", sym: "SENSEX", name: "BSE Sensex" },
  BSE: { y: "^BSESN", sym: "SENSEX", name: "BSE Sensex" },
  BANKNIFTY: { y: "^NSEBANK", sym: "BANKNIFTY", name: "Bank Nifty" },
  NIFTYBANK: { y: "^NSEBANK", sym: "BANKNIFTY", name: "Bank Nifty" },
  NIFTYIT: { y: "^CNXIT", sym: "NIFTYIT", name: "Nifty IT" },
};

// Indian NSE stocks — common name → Yahoo .NS symbol.
const NSE_STOCKS: Record<string, { y: string; name: string }> = {
  RELIANCE: { y: "RELIANCE.NS", name: "Reliance Industries" },
  TCS:      { y: "TCS.NS",      name: "Tata Consultancy Services" },
  INFY:     { y: "INFY.NS",     name: "Infosys" },
  INFOSYS:  { y: "INFY.NS",     name: "Infosys" },
  HDFCBANK: { y: "HDFCBANK.NS", name: "HDFC Bank" },
  ICICIBANK:{ y: "ICICIBANK.NS",name: "ICICI Bank" },
  SBIN:     { y: "SBIN.NS",     name: "State Bank of India" },
  SBI:      { y: "SBIN.NS",     name: "State Bank of India" },
  LT:       { y: "LT.NS",       name: "Larsen & Toubro" },
  WIPRO:    { y: "WIPRO.NS",    name: "Wipro" },
  HCLTECH:  { y: "HCLTECH.NS",  name: "HCL Technologies" },
  MARUTI:   { y: "MARUTI.NS",   name: "Maruti Suzuki" },
  SUNPHARMA:{ y: "SUNPHARMA.NS",name: "Sun Pharmaceutical" },
  TITAN:    { y: "TITAN.NS",    name: "Titan Company" },
  ITC:      { y: "ITC.NS",      name: "ITC Limited" },
  AXISBANK: { y: "AXISBANK.NS", name: "Axis Bank" },
  BAJFINANCE:{ y:"BAJFINANCE.NS",name:"Bajaj Finance" },
  KOTAKBANK:{ y: "KOTAKBANK.NS",name: "Kotak Mahindra Bank" },
  BHARTIARTL:{ y:"BHARTIARTL.NS",name:"Bharti Airtel" },
  AIRTEL:   { y: "BHARTIARTL.NS",name:"Bharti Airtel" },
  HINDUNILVR:{ y:"HINDUNILVR.NS",name:"Hindustan Unilever" },
  HUL:      { y: "HINDUNILVR.NS",name:"Hindustan Unilever" },
  POWERGRID:{ y: "POWERGRID.NS", name:"Power Grid Corp" },
  ASIANPAINT:{ y:"ASIANPAINT.NS",name:"Asian Paints" },
  ULTRACEMCO:{ y:"ULTRACEMCO.NS",name:"UltraTech Cement" },
};

export interface Resolved {
  assetType: AssetType;
  display: string; // canonical display symbol
  name: string;
  yahoo?: string; // yahoo symbol if applicable
  coingecko?: string; // coingecko id if crypto
}

export function resolveSymbol(raw: string): Resolved {
  // Pass .NS symbols through directly as Indian NSE equities.
  if (/^[A-Z0-9]+\.NS$/i.test(raw.trim())) {
    const upper = raw.trim().toUpperCase();
    return { assetType: "equity", display: upper, name: upper, yahoo: upper };
  }
  const key = raw.trim().toUpperCase().replace(/^\$/, "").replace(/-USD$/, "");
  if (CRYPTO[key]) {
    const c = CRYPTO[key];
    return { assetType: "crypto", display: c.sym, name: c.name, coingecko: c.id };
  }
  if (COMMODITY[key]) {
    const c = COMMODITY[key];
    return { assetType: "commodity", display: c.sym, name: c.name, yahoo: c.y };
  }
  if (INDEX[key]) {
    const i = INDEX[key];
    return { assetType: "index", display: i.sym, name: i.name, yahoo: i.y };
  }
  // Indian NSE stocks (common names without .NS suffix)
  if (NSE_STOCKS[key]) {
    const s = NSE_STOCKS[key];
    return { assetType: "equity", display: key, name: s.name, yahoo: s.y };
  }
  // default: treat as equity/ETF ticker on Yahoo
  return { assetType: "equity", display: key, name: key, yahoo: key };
}

// ---------------------------------------------------------------- Yahoo
export async function yahooFetch(path: string): Promise<any> {
  const hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const host of hosts) {
      try {
        const r = await fetch(`https://${host}${path}`, {
          headers: { "User-Agent": UA, Accept: "application/json" },
        });
        if (r.status === 429 || r.status >= 500) {
          lastErr = new Error(`yahoo ${r.status}`);
          continue;
        }
        if (!r.ok) {
          lastErr = new Error(`yahoo ${r.status}`);
          continue;
        }
        return await r.json();
      } catch (e) {
        lastErr = e;
      }
    }
    await sleep(500 * (attempt + 1));
  }
  throw lastErr ?? new Error("yahoo failed");
}

export interface ChartResult {
  quote: Quote;
  candles: Candle[];
}

export async function yahooChart(
  resolved: Resolved,
  range = "1y",
): Promise<ChartResult> {
  const ysym = resolved.yahoo!;
  const key = `yc:${ysym}:${range}`;
  return cached(key, 60_000, async () => {
    const json = await yahooFetch(
      `/v8/finance/chart/${encodeURIComponent(ysym)}?interval=1d&range=${range}`,
    );
    const res = json?.chart?.result?.[0];
    if (!res) throw new Error("no chart data");
    const meta = res.meta ?? {};
    const ts: number[] = res.timestamp ?? [];
    const q = res.indicators?.quote?.[0] ?? {};
    const candles: Candle[] = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i],
        h = q.high?.[i],
        l = q.low?.[i],
        c = q.close?.[i],
        v = q.volume?.[i];
      if (c == null) continue;
      candles.push({ t: ts[i], o: o ?? c, h: h ?? c, l: l ?? c, c, v: v ?? 0 });
    }
    const price = meta.regularMarketPrice ?? candles.at(-1)?.c ?? 0;
    // Daily change = last close vs previous *daily* close. For multi-month ranges
    // meta.chartPreviousClose is the pre-range close (~1y ago), so prefer candles.
    const prevClose =
      candles.length >= 2
        ? candles[candles.length - 2].c
        : (meta.chartPreviousClose ?? meta.previousClose ?? price);
    const changePct = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;
    const quote: Quote = {
      symbol: resolved.display,
      name: meta.longName || meta.shortName || resolved.name,
      assetType: resolved.assetType,
      price,
      changePct,
      currency: meta.currency ?? "USD",
      asOf: new Date((meta.regularMarketTime ?? Date.now() / 1000) * 1000).toISOString(),
      source: "Yahoo Finance",
    };
    return { quote, candles };
  });
}

// ---------------------------------------------------------------- CoinGecko
const CG = "https://api.coingecko.com/api/v3";

export async function coingeckoChart(resolved: Resolved): Promise<ChartResult> {
  const id = resolved.coingecko!;
  return cached(`cg:${id}`, 60_000, async () => {
    // Primary: a single market_chart call (no `interval` param — Enterprise-only).
    const chartJson = await fetchJsonRetry(
      `${CG}/coins/${id}/market_chart?vs_currency=usd&days=365`,
    );
    const prices: [number, number][] = chartJson?.prices ?? [];
    const candles: Candle[] = prices.map(([ms, c]) => ({
      t: Math.floor(ms / 1000),
      o: c,
      h: c,
      l: c,
      c,
      v: 0,
    }));
    // Series-derived price/change as the resilient baseline.
    let price = candles.at(-1)?.c ?? 0;
    let changePct = 0;
    if (candles.length >= 2) {
      const prev = candles[candles.length - 2].c;
      changePct = prev ? ((price - prev) / prev) * 100 : 0;
    }
    // Best-effort refinement with live spot price (non-fatal if rate-limited).
    try {
      const sp = await fetchJsonRetry(
        `${CG}/simple/price?ids=${id}&vs_currencies=usd&include_24hr_change=true`,
      );
      if (sp?.[id]?.usd != null) price = sp[id].usd;
      if (sp?.[id]?.usd_24h_change != null) changePct = sp[id].usd_24h_change;
    } catch {
      /* keep series-derived values */
    }
    if (!price) throw new Error("coingecko: no price for " + id);
    const quote: Quote = {
      symbol: resolved.display,
      name: resolved.name,
      assetType: "crypto",
      price,
      changePct,
      currency: "USD",
      asOf: new Date().toISOString(),
      source: "CoinGecko",
    };
    return { quote, candles };
  });
}

// ---------------------------------------------------------------- Coinbase (primary crypto)
// Keyless and reliable, with real OHLC candles (better technicals than CoinGecko).
export async function coinbaseChart(resolved: Resolved): Promise<ChartResult> {
  const product = `${resolved.display}-USD`;
  return cached(`cb:${product}`, 60_000, async () => {
    // Daily candles, newest-first: [time, low, high, open, close, volume]
    const rows: number[][] = await fetchJsonRetry(
      `https://api.exchange.coinbase.com/products/${product}/candles?granularity=86400`,
    );
    if (!Array.isArray(rows) || rows.length === 0)
      throw new Error("coinbase: no candles for " + product);
    const candles: Candle[] = rows
      .slice()
      .reverse()
      .map((r) => ({ t: r[0], o: r[3], h: r[2], l: r[1], c: r[4], v: r[5] }));
    const prevClose = candles.length >= 2 ? candles[candles.length - 2].c : candles.at(-1)!.c;
    let price = candles.at(-1)?.c ?? 0;
    // Refine to the live spot price (non-fatal).
    try {
      const spot = await fetchJsonRetry(`https://api.coinbase.com/v2/prices/${product}/spot`);
      const amt = Number(spot?.data?.amount);
      if (amt) price = amt;
    } catch {
      /* keep last candle close */
    }
    const changePct = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;
    const quote: Quote = {
      symbol: resolved.display,
      name: resolved.name,
      assetType: "crypto",
      price,
      changePct,
      currency: "USD",
      asOf: new Date().toISOString(),
      source: "Coinbase",
    };
    return { quote, candles };
  });
}

// ---------------------------------------------------------------- unified
export async function getChart(raw: string, range = "1y"): Promise<ChartResult> {
  const resolved = resolveSymbol(raw);
  if (resolved.assetType === "crypto") {
    try {
      return await coinbaseChart(resolved);
    } catch {
      return await coingeckoChart(resolved); // fallback for coins not on Coinbase
    }
  }
  return yahooChart(resolved, range);
}

// ---------------------------------------------------------------- Fear & Greed
export async function getCryptoFearGreed(): Promise<FearGreed> {
  return cached("fng", 10 * 60_000, async () => {
    const json = (await fetch("https://api.alternative.me/fng/?limit=1", {
      headers: { Accept: "application/json" },
    }).then((r) => r.json())) as any;
    const d = json?.data?.[0] ?? {};
    return {
      value: Number(d.value ?? 50),
      classification: d.value_classification ?? "Neutral",
      asOf: new Date(Number(d.timestamp ?? Date.now() / 1000) * 1000).toISOString(),
      market: "crypto",
      source: "alternative.me",
    };
  });
}

// ---------------------------------------------------------------- search
export interface SearchHit {
  symbol: string;
  name: string;
  assetType: AssetType;
}

const STATIC_HITS: SearchHit[] = [
  ...Object.values(CRYPTO).map((c) => ({ symbol: c.sym, name: c.name, assetType: "crypto" as AssetType })),
  ...Object.values(COMMODITY).map((c) => ({ symbol: c.sym, name: c.name, assetType: "commodity" as AssetType })),
  ...Object.values(INDEX).map((i) => ({ symbol: i.sym, name: i.name, assetType: "index" as AssetType })),
];

export async function searchSymbols(q: string): Promise<SearchHit[]> {
  const query = q.trim();
  if (!query) return [];
  const local = dedupe(
    STATIC_HITS.filter(
      (h) =>
        h.symbol.toLowerCase().includes(query.toLowerCase()) ||
        h.name.toLowerCase().includes(query.toLowerCase()),
    ),
  ).slice(0, 5);
  let remote: SearchHit[] = [];
  try {
    remote = await cached(`search:${query.toLowerCase()}`, 5 * 60_000, async () => {
      const json = await yahooFetch(
        `/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=6&newsCount=0`,
      );
      return (json?.quotes ?? [])
        .filter((x: any) => x.symbol && (x.quoteType === "EQUITY" || x.quoteType === "ETF" || x.quoteType === "INDEX"))
        .map((x: any) => ({
          symbol: x.symbol,
          name: x.shortname || x.longname || x.symbol,
          assetType: (x.quoteType === "ETF" ? "etf" : x.quoteType === "INDEX" ? "index" : "equity") as AssetType,
        }));
    });
  } catch {
    /* yahoo search best-effort */
  }
  return dedupe([...local, ...remote]).slice(0, 8);
}

function dedupe(hits: SearchHit[]): SearchHit[] {
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const h of hits) {
    if (seen.has(h.symbol)) continue;
    seen.add(h.symbol);
    out.push(h);
  }
  return out;
}
