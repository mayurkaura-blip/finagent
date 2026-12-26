// Access to the shared sector-valuation engine (a dedicated StockChatAgent
// instance) from the Worker, MCP tools, and per-user agents' chat grounding.

import { getAgentByName } from "agents";
import { INDEXES, SECTOR_ENGINE, indexForSymbol, sectorToContext, type IndexDef, type SectorAnalysis } from "./sectors";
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

export async function getSectorAnalysis(env: Env, query: string): Promise<SectorAnalysis | null> {
  const def = resolveIndex(query);
  if (!def) return null;
  const engine = await getAgentByName(env.STOCK_AGENT, SECTOR_ENGINE);
  const r = await engine.fetch(new Request(`https://engine/api/sectors/${def.id}`));
  return r.status === 200 ? ((await r.json()) as SectorAnalysis) : null;
}

// Chat grounding: only fires for symbols that are one of our index ETFs.
export async function sectorContextFor(env: Env, symbol: string): Promise<string | null> {
  if (!indexForSymbol(symbol)) return null;
  const a = await getSectorAnalysis(env, symbol).catch(() => null);
  return a ? sectorToContext(a) : null;
}
