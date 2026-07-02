// Typed client for the FinAgent Worker API. Same-origin fetch sends cookies automatically.

export type AssetType = "equity" | "etf" | "crypto" | "commodity" | "index" | "sector";

export interface Quote {
  symbol: string;
  name: string;
  assetType: AssetType;
  price: number;
  changePct: number;
  currency: string;
  asOf: string;
  source: string;
}
export interface Technicals {
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  atr14: number | null;
  support: number | null;
  resistance: number | null;
  trend: "up" | "down" | "sideways";
  high52w: number | null;
  low52w: number | null;
}
export interface ValueBlock {
  fairValueLow: number | null;
  fairValueHigh: number | null;
  buyBelow: number | null;
  rationale: string;
}
export interface TargetBlock {
  entry: number | null;
  stop: number | null;
  target: number | null;
  rationale: string;
}
export interface Targets {
  longTerm: ValueBlock;
  shortTerm: TargetBlock;
  conviction: "low" | "medium" | "high";
  stance: "accumulate" | "hold" | "reduce" | "avoid" | "watch";
  asOf: string;
}
export interface Analysis {
  quote: Quote;
  technicals: Technicals;
  targets: Targets;
  signals: string[];
  spark?: number[];
  disclaimer: string;
}
export interface FearGreed {
  value: number;
  classification: string;
  asOf: string;
  market: "crypto" | "stocks";
  source: string;
}
export interface WatchItem {
  symbol: string;
  asset_type: AssetType;
  target_horizon: "long" | "short" | "both";
  note: string;
  added_at: number;
}
export interface SearchHit {
  symbol: string;
  name: string;
  assetType: AssetType;
}
export interface HistoryItem {
  role: "user" | "assistant";
  content: string;
  symbol: string | null;
  created_at: number;
}
export interface WatchRanked {
  symbol: string;
  name?: string;
  assetType?: AssetType;
  price?: number;
  changePct?: number;
  stance?: string;
  conviction?: string;
  error?: string;
}

async function jget<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "same-origin" });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return (await r.json()) as T;
}

export const api = {
  config: () => jget<{ sitekey: string; verified: boolean }>("/api/config"),
  verify: async (token: string) => {
    const r = await fetch("/api/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ token }),
    });
    return r.ok;
  },
  search: (q: string) => jget<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`),
  analyze: (symbol: string) => jget<Analysis>(`/api/analyze?symbol=${encodeURIComponent(symbol)}`),
  fearGreed: () => jget<FearGreed>("/api/feargreed"),
  history: () => jget<HistoryItem[]>("/api/history"),
  clearHistory: () =>
    fetch("/api/history/clear", { method: "POST", credentials: "same-origin" }),
  watchlist: () => jget<WatchItem[]>("/api/watchlist"),
  addWatch: (symbol: string, target_horizon = "both") =>
    fetch("/api/watchlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ symbol, target_horizon }),
    }).then((r) => r.json() as Promise<WatchItem[]>),
  removeWatch: (symbol: string) =>
    fetch(`/api/watchlist?symbol=${encodeURIComponent(symbol)}`, {
      method: "DELETE",
      credentials: "same-origin",
    }).then((r) => r.json() as Promise<WatchItem[]>),
  analyzeWatchlist: () => jget<WatchRanked[]>("/api/watchlist/analyze"),

  // Stream a chat reply, invoking onChunk with each text delta.
  streamChat: async (
    message: string,
    symbol: string | null,
    onChunk: (t: string) => void,
    signal?: AbortSignal,
  ) => {
    const r = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ message, symbol }),
      signal,
    });
    if (!r.ok || !r.body) throw new Error(`chat -> ${r.status}`);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      onChunk(dec.decode(value, { stream: true }));
    }
  },
};

export function fmt(n: number | null | undefined, dp = 2): string {
  if (n == null || !isFinite(n)) return "—";
  return n.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
