import { getAgentByName } from "agents";
import { StockChatAgent } from "./agent";
import type { Env } from "./types";
import { searchSymbols, getCryptoFearGreed } from "./market";
import { analyzeSymbol } from "./analyze";
import { getSymbolNews } from "./news";
import { getScorecard, getScreener } from "./fundamentals";
import { analyzePortfolio, clampAmount, parseHoldings, recommended } from "./portfolio";

// Recommended portfolios are the same for everyone; cache per market + amount.
const recCache = new Map<string, { at: number; v: unknown }>();
async function recommendedCached(env: Env, market: "US" | "IN", amount: number) {
  const key = `${market}:${amount}`;
  const hit = recCache.get(key);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.v;
  const v = await recommended(env, market, amount);
  recCache.set(key, { at: Date.now(), v });
  return v;
}
import { getCleanResult, getCleanScreener } from "./shariah";
import { getDayTradeSetup, runTimeMachine } from "./daytrader";
import { getIndiaIndices, getNifty50Movers, getIndiaScreener, indiaMarketStatus } from "./india";
import { getFilingSummary } from "./filings";
import { getConviction } from "./thesis";
import { getEarnings, getEarningsDetail } from "./earnings";
import { getMacro } from "./macro";
import { getAnalystView } from "./analysts";
import { SECTOR_ENGINE } from "./sectors";
import { engineRequest } from "./sectorContext";
import { CHAT_MODELS, isAllowedModel } from "./models";
import { buildDataBlock, systemForData, runModelOnce } from "./grounding";
import type { ChatMessage } from "./types";
import { handleMcp } from "./mcp";
import { verifyTurnstile } from "./turnstile";

export { StockChatAgent };

const json = (data: unknown, status = 200, extra?: HeadersInit) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...(extra ?? {}) },
  });

function getUid(request: Request): string | null {
  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(/(?:^|;\s*)uid=([^;]+)/);
  return m ? m[1] : null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // Remote MCP server — exposes FinAgent's analysis engine as MCP tools.
    if (path === "/mcp") {
      return handleMcp(request, env);
    }

    if (path.startsWith("/api/")) {
      // ---- stateless data endpoints (no per-user state) ----
      if (path === "/api/config") {
        return json({ sitekey: env.TURNSTILE_SITEKEY });
      }
      if (path === "/api/verify" && request.method === "POST") {
        const { token } = (await request.json().catch(() => ({}))) as { token?: string };
        const ok = await verifyTurnstile(env, token ?? null, request.headers.get("CF-Connecting-IP"));
        if (!ok) return json({ ok: false }, 403);
        let uid = getUid(request);
        if (!uid) {
          uid = crypto.randomUUID();
          return json({ ok: true }, 200, {
            "set-cookie": `uid=${uid}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`,
          });
        }
        return json({ ok: true });
      }
      if (path === "/api/search") {
        return json({ results: await searchSymbols(url.searchParams.get("q") || "") });
      }
      if (path === "/api/analyze") {
        const sym = url.searchParams.get("symbol");
        if (!sym) return json({ error: "symbol required" }, 400);
        try {
          return json(await analyzeSymbol(sym));
        } catch (e: any) {
          return json({ error: String(e?.message ?? e) }, 502);
        }
      }
      if (path === "/api/fear-greed") {
        try {
          return json(await getCryptoFearGreed());
        } catch (e: any) {
          return json({ error: String(e?.message ?? e) }, 502);
        }
      }
      if (path === "/api/news") {
        const sym = url.searchParams.get("symbol");
        if (!sym) return json({ error: "symbol required" }, 400);
        try {
          return json(await getSymbolNews(sym));
        } catch (e: any) {
          return json({ error: String(e?.message ?? e) }, 502);
        }
      }
      if (path === "/api/fundamentals") {
        const sym = url.searchParams.get("symbol");
        if (!sym) return json({ error: "symbol required" }, 400);
        try {
          return json(await getScorecard(sym));
        } catch (e: any) {
          return json({ error: String(e?.message ?? e) }, 502);
        }
      }
      if (path === "/api/screener") {
        try {
          return json(await getScreener());
        } catch (e: any) {
          return json({ error: String(e?.message ?? e) }, 502);
        }
      }
      if (path === "/api/india-screener") {
        const index = url.searchParams.get("index") === "sensex" ? "sensex" : "nifty";
        try { return json(await getIndiaScreener(index)); }
        catch (e: any) { return json({ error: String(e?.message ?? e) }, 502); }
      }
      if (path === "/api/earnings") {
        const sym = url.searchParams.get("symbol");
        const list = (url.searchParams.get("symbols") || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 50);
        if (!sym && !list.length) return json({ error: "symbol or symbols required" }, 400);
        try { return json(sym ? await getEarningsDetail(env, sym) : { earnings: await getEarnings(env, list) }); }
        catch (e: any) { return json({ error: String(e?.message ?? e) }, 502); }
      }
      if (path === "/api/macro") {
        return json(await getMacro(env));
      }
      if (path === "/api/analyst") {
        const sym = url.searchParams.get("symbol");
        if (!sym) return json({ error: "symbol required" }, 400);
        return json(await getAnalystView(env, sym));
      }
      if (path === "/api/india-indices") {
        try {
          const [indices, movers] = await Promise.all([getIndiaIndices(), getNifty50Movers()]);
          return json({ ...indices, movers: movers.movers, marketStatus: indiaMarketStatus(Date.now()) });
        } catch (e: any) { return json({ error: String(e?.message ?? e) }, 502); }
      }
      if (path === "/api/daysetup") {
        const sym = url.searchParams.get("symbol");
        if (!sym) return json({ error: "symbol required" }, 400);
        try { return json(await getDayTradeSetup(sym)); }
        catch (e: any) { return json({ error: String(e?.message ?? e) }, 502); }
      }
      if (path === "/api/timemachine") {
        const sym   = url.searchParams.get("symbol");
        const entry  = Number(url.searchParams.get("entry"));
        const stop   = Number(url.searchParams.get("stop"));
        const target = Number(url.searchParams.get("target"));
        if (!sym || !entry || !stop || !target) return json({ error: "symbol, entry, stop, target required" }, 400);
        try { return json(await runTimeMachine(sym, entry, stop, target)); }
        catch (e: any) { return json({ error: String(e?.message ?? e) }, 502); }
      }
      if (path === "/api/clean") {
        const sym = url.searchParams.get("symbol");
        if (!sym) return json({ error: "symbol required" }, 400);
        try { return json(await getCleanResult(sym)); }
        catch (e: any) { return json({ error: String(e?.message ?? e) }, 502); }
      }
      if (path === "/api/clean-screener") {
        try { return json(await getCleanScreener()); }
        catch (e: any) { return json({ error: String(e?.message ?? e) }, 502); }
      }
      if (path === "/api/filings") {
        const sym = url.searchParams.get("symbol");
        if (!sym) return json({ error: "symbol required" }, 400);
        try {
          return json(await getFilingSummary(sym, env));
        } catch (e: any) {
          return json({ error: String(e?.message ?? e) }, 502);
        }
      }
      if (path === "/api/conviction") {
        const sym = url.searchParams.get("symbol");
        if (!sym) return json({ error: "symbol required" }, 400);
        try {
          return json(await getConviction(sym));
        } catch (e: any) {
          return json({ error: String(e?.message ?? e) }, 502);
        }
      }

      if (path === "/api/models") {
        return json({ models: CHAT_MODELS });
      }
      if (path === "/api/compare" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as {
          message?: string;
          symbol?: string | null;
          models?: string[];
        };
        const message = (body.message || "").trim();
        if (!message) return json({ error: "message required" }, 400);
        const picked = (body.models || []).filter(isAllowedModel);
        if (picked.length !== 2) return json({ error: "exactly two valid models required" }, 400);
        try {
          const dataBlock = await buildDataBlock(body.symbol ?? null, env);
          const messages: ChatMessage[] = [
            { role: "system", content: systemForData(dataBlock) },
            { role: "user", content: message },
          ];
          const [a, b] = await Promise.all([
            runModelOnce(env, picked[0], messages),
            runModelOnce(env, picked[1], messages),
          ]);
          return json({ a, b, symbol: body.symbol ?? null });
        } catch (e: any) {
          return json({ error: String(e?.message ?? e) }, 502);
        }
      }

      // ---- sector & index valuation (shared engine instance) ----
      if (path === "/api/portfolio/recommended") {
        const market = url.searchParams.get("market") === "IN" ? "IN" : "US";
        const amount = clampAmount(Number(url.searchParams.get("amount")));
        return json(await recommendedCached(env, market, amount));
      }
      if (path === "/api/portfolio/analyze" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { holdings?: unknown; amount?: unknown; market?: unknown };
        const holdings = parseHoldings(body.holdings);
        if (!holdings) return json({ error: "holdings: 1–20 items of { symbol, weight > 0 }" }, 400);
        return json(await analyzePortfolio(env, holdings, clampAmount(Number(body.amount)), body.market === "IN" ? "IN" : "US"));
      }
      if (path === "/api/backtest") {
        return request.method === "GET" ? engineRequest(env, path) : json({ error: "not found" }, 404);
      }
      if (path === "/api/markets" || path.startsWith("/api/markets/")) {
        return request.method === "GET" ? engineRequest(env, path) : json({ error: "not found" }, 404);
      }
      if (path === "/api/sectors" || path.startsWith("/api/sectors/")) {
        if (request.method === "GET" && path !== "/api/sectors/universe") return engineRequest(env, path);
        if (request.method === "POST" && path === "/api/sectors/refresh") {
          const engine = await getAgentByName(env.STOCK_AGENT, SECTOR_ENGINE);
          return engine.fetch(new Request(request.url, { method: "POST" })); // no client-supplied body reaches the engine
        }
        return json({ error: "not found" }, 404);
      }

      // ---- stateful endpoints routed to the per-user agent DO ----
      // Reserved instance names (e.g. the sector engine) can never be a user id.
      const rawUid = getUid(request);
      const uid = rawUid && !rawUid.startsWith("__") ? rawUid : "demo";
      const agent = await getAgentByName(env.STOCK_AGENT, uid);
      return agent.fetch(request);
    }

    // ---- static assets / SPA fallback ----
    return env.ASSETS.fetch(request);
  },
};
