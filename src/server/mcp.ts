// FinAgent remote MCP server — exposes the analysis engine as Model Context
// Protocol tools so any MCP client (Claude, Workers AI Playground, MCP Inspector,
// other agents) can call FinAgent's stock analysis over the internet.
//
// Hand-rolled stateless JSON-RPC 2.0 over Streamable HTTP (POST /mcp). This
// deliberately avoids the Agents-SDK createMcpHandler path, which would require
// upgrading `agents` 0.16 -> 0.20 (MCP SDK v2) — a risky jump on a live Worker
// with a running Durable Object. Every tool reuses the existing, deterministic
// analysis functions; nothing new is invented here.

import { analyzeSymbol, analysisToContext } from "./analyze";
import { getScorecard, getScreener, scorecardToContext } from "./fundamentals";
import { getConviction, convictionToContext } from "./thesis";
import { getSymbolNews, newsToContext } from "./news";
import { getFilingSummary, filingsToContext } from "./filings";
import { getCryptoFearGreed, searchSymbols } from "./market";
import { getMacro, macroToContext } from "./macro";
import { getAnalystView, analystToContext } from "./analysts";
import { getEarningsDetail, earningsToContext } from "./earnings";
import { getSectorAnalysis } from "./sectorContext";
import { INDEXES, sectorToContext } from "./sectors";
import { INDIA_INDEXES } from "./nse";
import { getCleanResult, getCleanScreener } from "./shariah";
import type { Env } from "./types";

const DEFAULT_PROTOCOL = "2025-06-18";
const SERVER_INFO = {
  name: "finagent",
  version: "1.0.0",
  title: "FinAgent — AI Investment Analyst",
};

const INSTRUCTIONS =
  "FinAgent is a multi-asset investment analysis server. Use it to get a blended " +
  "fund-manager conviction rating, a Warren-Buffett-style value scorecard (from SEC " +
  "filings), technical price targets, an AI summary of the latest 10-K/10-Q, recent " +
  "news with sentiment, a value-stock screener, and the crypto Fear & Greed index for " +
  "stocks, ETFs, crypto, and commodities. Educational information only — not financial advice.";

// CORS so browser-based MCP clients (MCP Inspector, Workers AI Playground) connect.
const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, mcp-session-id, mcp-protocol-version, authorization",
  "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version",
};

const sym = { type: "string", description: "Ticker or name — stock/ETF (AAPL, SPY), crypto (BTC, ETH), or commodity (GOLD, SILVER)." };

interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: any, env: Env) => Promise<{ text: string; data: unknown }>;
}

const TOOLS: McpTool[] = [
  {
    name: "get_conviction",
    title: "Fund-manager conviction",
    description:
      "The headline call: a blended 0–100 conviction rating (Strong Buy → Avoid) that fuses business quality, valuation, technicals, and news sentiment, with an auto-generated bull and bear case. Start here for an overall view on any asset.",
    inputSchema: { type: "object", properties: { symbol: sym }, required: ["symbol"] },
    run: async (a, env) => {
      void env;
      const c = await getConviction(String(a.symbol));
      return { text: convictionToContext(c), data: c };
    },
  },
  {
    name: "get_value_scorecard",
    title: "Buffett value scorecard",
    description:
      "Warren-Buffett-style fundamental analysis from SEC EDGAR filings: an A–F grade, a 6-point quality checklist (returns on capital, margins, debt, free cash flow, earnings consistency, margin of safety), intrinsic-value estimate vs price, and a plain-English verdict. Sector-aware (handles banks, REITs, buyback-heavy firms). US-listed stocks only.",
    inputSchema: { type: "object", properties: { symbol: sym }, required: ["symbol"] },
    run: async (a, env) => {
      void env;
      const s = await getScorecard(String(a.symbol));
      return { text: scorecardToContext(s), data: s };
    },
  },
  {
    name: "get_technical_analysis",
    title: "Technical analysis & targets",
    description:
      "Technical read from live prices: trend, RSI, MACD, ATR, support/resistance, 52-week range, plus a long-term value/macro range and short-term entry / stop / target levels. Works for stocks, ETFs, crypto, and commodities.",
    inputSchema: { type: "object", properties: { symbol: sym }, required: ["symbol"] },
    run: async (a, env) => {
      void env;
      const an = await analyzeSymbol(String(a.symbol));
      return { text: analysisToContext(an), data: an };
    },
  },
  {
    name: "get_filing_summary",
    title: "Latest SEC filing summary",
    description:
      "Fetches the company's most recent 10-K/10-Q from SEC EDGAR and returns an AI-written briefing: what changed, management tone, and the key risks in plain English, plus links to recent filings. US-listed stocks only.",
    inputSchema: { type: "object", properties: { symbol: sym }, required: ["symbol"] },
    run: async (a, env) => {
      const f = await getFilingSummary(String(a.symbol), env);
      return { text: filingsToContext(f), data: f };
    },
  },
  {
    name: "get_news_sentiment",
    title: "News & sentiment",
    description:
      "Recent headlines for an asset with per-headline sentiment scoring, a net-sentiment read, and flags for geopolitical/event risk.",
    inputSchema: {
      type: "object",
      properties: { symbol: sym, limit: { type: "number", description: "Max headlines (default 8)." } },
      required: ["symbol"],
    },
    run: async (a, env) => {
      void env;
      const n = await getSymbolNews(String(a.symbol), Math.min(Math.max(Number(a.limit) || 8, 1), 15));
      return { text: newsToContext(n), data: n };
    },
  },
  {
    name: "screen_value_stocks",
    title: "Value-stock screener",
    description:
      "Ranks a curated universe of quality US large-caps by Buffett-style quality + margin of safety. Returns the top value setups (grade, valuation, ROE, debt, FCF, P/E, margin of safety) — undervalued, high-quality names first.",
    inputSchema: { type: "object", properties: {} },
    run: async (_a, env) => {
      void env;
      const s = await getScreener();
      const top = s.rows.slice(0, 12);
      const text =
        `VALUE SCREENER (${s.rows.length} names, ranked; source ${s.source}):\n` +
        top.map((r, i) => `  ${i + 1}. ${r.symbol} — grade ${r.grade}, ${r.valuation}, margin of safety ${r.marginOfSafety ?? "?"}%, ROE ${r.roe ?? "?"}%, P/E ${r.pe ?? "?"}`).join("\n");
      return { text, data: s };
    },
  },
  {
    name: "get_fear_greed",
    title: "Crypto Fear & Greed index",
    description: "The current crypto Fear & Greed index (0 = extreme fear, 100 = extreme greed) with its classification — a contrarian market-sentiment gauge.",
    inputSchema: { type: "object", properties: {} },
    run: async (_a, env) => {
      void env;
      const fg = await getCryptoFearGreed();
      return { text: `Crypto Fear & Greed: ${fg.value} (${fg.classification}) as of ${fg.asOf} — source ${fg.source}.`, data: fg };
    },
  },
  {
    name: "get_macro",
    title: "Macro backdrop (rates, inflation, USD)",
    description:
      "The live macro backdrop from FRED (St. Louis Fed): 10-year Treasury & real yields, inflation expectations, Fed funds rate, CPI, the broad US Dollar index, and VIX — plus a one-line read of what it means for gold/silver and rate-sensitive assets. Real yields are the dominant driver of precious metals.",
    inputSchema: { type: "object", properties: {} },
    run: async (_a, env) => {
      const m = await getMacro(env);
      return { text: macroToContext(m), data: m };
    },
  },
  {
    name: "get_analyst_view",
    title: "Analyst consensus",
    description:
      "Wall-Street analyst consensus from Finnhub (Strong Buy → Strong Sell, with the vote breakdown) plus company profile — a forward-looking view that complements the backward-looking SEC-filing scorecard. US-listed stocks only.",
    inputSchema: { type: "object", properties: { symbol: sym }, required: ["symbol"] },
    run: async (a, env) => {
      const v = await getAnalystView(env, String(a.symbol));
      return { text: analystToContext(v), data: v };
    },
  },
  {
    name: "get_earnings",
    title: "Earnings calendar",
    description:
      "Next and last earnings report dates for a stock (flagging whether the next date is confirmed or estimated), plus consensus EPS and revenue estimates for the upcoming quarter. Covers US and Indian (NSE .NS / BSE .BO) equities.",
    inputSchema: { type: "object", properties: { symbol: sym }, required: ["symbol"] },
    run: async (a, env) => {
      const e = await getEarningsDetail(env, String(a.symbol));
      return { text: earningsToContext(e), data: e };
    },
  },
  {
    name: "get_sector_valuation",
    title: "Sector / index valuation",
    description:
      "Buffett-style valuation of a whole index or US sector: 10-yr P/E history (median & range), earnings growth, normalized 'fair' earnings, fair value from three methods (historical multiple, owner-earnings DCF, rate-adjusted multiple), price-to-value ('cents per dollar'), an undervalued / fair / overvalued verdict with reasons, quality grade, and the cheapest liquid ETF. Covers the S&P 500, the Dow and the 11 US sectors (SEC bottom-up), plus India's Nifty indices and sectors (NSE official P/E history).",
    inputSchema: {
      type: "object",
      properties: {
        index: { type: "string", description: `ETF ticker or name — US: ${INDEXES.map((d) => `${d.name} (${d.etf})`).join(", ")}; India: ${INDIA_INDEXES.map((d) => d.name).join(", ")}.` },
      },
      required: ["index"],
    },
    run: async (a, env) => {
      const s = await getSectorAnalysis(env, String(a.index));
      if (!s) return { text: `No valuation available for "${a.index}" (unknown index, or the engine is still building its first dataset — try again in a few minutes).`, data: null };
      return { text: sectorToContext(s), data: s };
    },
  },
  {
    name: "get_clean_result",
    title: "Clean Picks — single-stock screen",
    description:
      "Checks whether a single US-listed stock passes Clean Picks criteria: (1) business activity not in a restricted industry, (2) debt/assets < 33 %, (3) liquid assets/assets < 33 %, (4) receivables/assets < 45 %. Returns a compliance verdict, purity score (0–100), and per-check details sourced from SEC 10-K filings.",
    inputSchema: { type: "object", properties: { symbol: sym }, required: ["symbol"] },
    run: async (a, env) => {
      void env;
      const c = await getCleanResult(String(a.symbol));
      const text = c.covered
        ? `${c.symbol} — ${c.compliant ? "CLEAN ✓" : "NOT CLEAN ✗"} (purity ${c.purityScore}/100). ${
            c.disqualifiers.length ? "Disqualifiers: " + c.disqualifiers.join("; ") : "All screens passed."
          }\n${c.checks.map(ch => `  [${ch.status === "pass" ? "✓" : ch.status === "fail" ? "✗" : "~"}] ${ch.label}: ${ch.detail}`).join("\n")}`
        : `${c.symbol}: ${c.reason}`;
      return { text, data: c };
    },
  },
  {
    name: "screen_clean_picks",
    title: "Clean Picks screener",
    description:
      "Screens a curated universe of quality US large-caps through the Clean Picks criteria (restricted-industry exclusion + 3 balance-sheet ratio tests from SEC 10-K filings). Returns only compliant companies, ranked by quality score and margin of safety.",
    inputSchema: { type: "object", properties: {} },
    run: async (_a, env) => {
      void env;
      const s = await getCleanScreener();
      const text =
        `CLEAN PICKS SCREENER — ${s.rows.length} compliant name(s), source ${s.source}:\n` +
        s.rows.slice(0, 12).map((r, i) =>
          `  ${i + 1}. ${r.symbol} — grade ${r.grade}, ${r.valuation}, MoS ${r.marginOfSafety ?? "?"}%, purity ${r.purityScore}/100`
        ).join("\n");
      return { text, data: s };
    },
  },
  {
    name: "search_symbols",
    title: "Search symbols",
    description: "Resolve a company name or partial ticker to tradable symbols across stocks, ETFs, crypto, and commodities.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "Company name or partial ticker, e.g. 'apple' or 'nvda'." } },
      required: ["query"],
    },
    run: async (a, env) => {
      void env;
      const hits = await searchSymbols(String(a.query));
      const text = hits.length
        ? "Matches:\n" + hits.map((h) => `  ${h.symbol} — ${h.name} (${h.assetType})`).join("\n")
        : "No matches.";
      return { text, data: { results: hits } };
    },
  },
];

// ---------------------------------------------------------------- JSON-RPC helpers
function rpcResult(id: unknown, result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    headers: { "content-type": "application/json", ...CORS },
  });
}
function rpcError(id: unknown, code: number, message: string, status = 200): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }), {
    status,
    headers: { "content-type": "application/json", ...CORS },
  });
}

// ---------------------------------------------------------------- handler
export async function handleMcp(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  // Stateless server: no server-initiated stream, so GET isn't a session opener.
  if (request.method === "GET") {
    return new Response(
      JSON.stringify({ server: SERVER_INFO, transport: "streamable-http", hint: "POST JSON-RPC 2.0 to this endpoint. Connect with an MCP client." }),
      { status: 200, headers: { "content-type": "application/json", ...CORS } },
    );
  }
  if (request.method !== "POST") return rpcError(null, -32000, "Method Not Allowed", 405);

  let msg: any;
  try {
    msg = await request.json();
  } catch {
    return rpcError(null, -32700, "Parse error");
  }
  // Batches were removed from MCP; if one arrives, reject clearly.
  if (Array.isArray(msg)) return rpcError(null, -32600, "Batch requests are not supported");

  const { id, method, params } = msg ?? {};

  // Notifications (no id) — acknowledge with 202 and no body.
  if (method && id === undefined) {
    return new Response(null, { status: 202, headers: CORS });
  }

  switch (method) {
    case "initialize":
      return rpcResult(id, {
        protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : DEFAULT_PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });

    case "ping":
      return rpcResult(id, {});

    case "tools/list":
      return rpcResult(id, {
        tools: TOOLS.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });

    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) {
        return rpcResult(id, { content: [{ type: "text", text: `Unknown tool: ${params?.name}` }], isError: true });
      }
      try {
        const { text, data } = await tool.run(params?.arguments ?? {}, env);
        return rpcResult(id, {
          content: [{ type: "text", text }],
          structuredContent: data,
        });
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        return rpcResult(id, { content: [{ type: "text", text: `Error running ${tool.name}: ${detail}` }], isError: true });
      }
    }

    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}
