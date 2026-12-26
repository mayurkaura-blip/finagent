// Access to the shared sector-valuation engine (a dedicated StockChatAgent
// instance) from the Worker, MCP tools, and per-user agents' chat grounding.

import { getAgentByName } from "agents";
import { INDEXES, SECTOR_ENGINE, fetchQuotes, indexForSymbol, sectorToContext, type IndexDef, type SectorAnalysis } from "./sectors";
import type { Env } from "./types";

// Accepts an ETF ticker (VOO, XLK, VGT…), the index id, or a name ("technology", "S&P 500").
export function resolveIndex(query: string): IndexDef | null {
  const q = query.trim().toLowerCase().replace(/[^a-z0-9& ]/g, "");
  return (
    indexForSymbol(query) ??
    INDEXES.find((d) => d.name.toLowerCase() === q || d.name.toLowerCase().startsWith(q)) ??
    (/(s ?& ?p|sp) ?500|sandp/.test(q) ? INDEXES[0] : null) ??
    (/\bdow\b/.test(q) ? INDEXES[1] : null)
  );
}

let universe: { at: number; tickers: string[] } | null = null;

// Call the engine with live quotes fetched in *this* isolate (the engine's own
// Yahoo access may be rate-limited after bulk refreshes). If quotes can't be
// fetched here either, the engine falls back to its last stored snapshot.
export async function engineRequest(env: Env, path: string): Promise<Response> {
  const engine = await getAgentByName(env.STOCK_AGENT, SECTOR_ENGINE);
  if (!universe || Date.now() - universe.at > 6 * 3600_000 || !universe.tickers.length) {
    const r = await engine.fetch(new Request("https://engine/api/sectors/universe"));
    universe = { at: Date.now(), tickers: ((await r.json()) as { tickers: string[] }).tickers ?? [] };
  }
  const quotes = universe.tickers.length ? await fetchQuotes(universe.tickers).catch(() => null) : null;
  return engine.fetch(
    new Request(`https://engine${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quotes }),
    }),
  );
}

export async function getSectorAnalysis(env: Env, query: string): Promise<SectorAnalysis | null> {
  const def = resolveIndex(query);
  if (!def) return null;
  const r = await engineRequest(env, `/api/sectors/${def.id}`);
  return r.status === 200 ? ((await r.json()) as SectorAnalysis) : null;
}

// Chat grounding: only fires for symbols that are one of our index ETFs.
export async function sectorContextFor(env: Env, symbol: string): Promise<string | null> {
  if (!indexForSymbol(symbol)) return null;
  const a = await getSectorAnalysis(env, symbol).catch(() => null);
  return a ? sectorToContext(a) : null;
}
