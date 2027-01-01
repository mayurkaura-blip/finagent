import { Agent } from "agents";
import type { Env, ChatMessage, WatchItem, Alert } from "./types";
import { DISCLAIMER } from "./types";
import { textToChunkedStream } from "./stream";
import { analyzeSymbol, analysisToContext } from "./analyze";
import { resolveSymbol } from "./market";
import { getSymbolNews, newsToContext } from "./news";
import { getScorecard, scorecardToContext } from "./fundamentals";
import { getConviction, convictionToContext } from "./thesis";
import { getMacro, macroConfigured, macroToContext } from "./macro";
import { getAnalystView, analystsConfigured, analystToContext } from "./analysts";
import { getEarnings, getEarningsDetail, earningsToContext } from "./earnings";
import { sendAlertDigest } from "./email";
import { isAllowedModel, DEFAULT_MODEL } from "./models";
import { gatewayConfigured, gatewayText } from "./gateway";
import { withLiveData } from "./personas";
import { SECTOR_ENGINE, analyzeAll, getJson, indexForSymbol, jobStatus, quoteUniverse, resolveQuotes, runStep, startRefresh, summarize, type Quotes, type SectorAnalysis, type SectorStore, type SectorSummary } from "./sectors";
import { COUNTRIES, TOPDOWN_MARKETS, analyzeMarket, asiaDataReady, indiaDataReady } from "./world";
import { applyCrossCheck } from "./crosscheck";
import { analyzeFunds, fundSummary, type FundHoldings } from "./funds";
import { getBacktest, pvHistory } from "./backtest";
import { marketContext, sectorContextFor } from "./sectorContext";
import { analyzePortfolio, clampAmount, parseHoldings, portfolioToContext, recommended } from "./portfolio";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

// Bump when a release adds data sources that need a one-off rebuild.
const MARKETS_DATA_VERSION = "2026-12-world-funds";

// Per-user stateful agent. One Durable Object instance per user id, so chat
// history and watchlists are physically isolated between users.
export class StockChatAgent extends Agent<Env> {
  async onStart() {
    // One named instance doubles as the shared sector-valuation engine (no user
    // data lives there). Reusing this class avoids a Durable Object migration.
    if (this.name === SECTOR_ENGINE) {
      this.sql`CREATE TABLE IF NOT EXISTS sector_kv (k TEXT PRIMARY KEY, v TEXT, at INTEGER)`;
      try {
        await this.schedule("0 8 * * 2", "sectorStartRefresh"); // weekly, Tuesday 08:00 UTC
      } catch {
        /* scheduling best-effort */
      }
      return;
    }
    this.sql`CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, title TEXT, created_at INTEGER, updated_at INTEGER)`;
    this.sql`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT, content TEXT, created_at INTEGER)`;
    this.sql`CREATE TABLE IF NOT EXISTS watchlist (symbol TEXT PRIMARY KEY, asset_type TEXT, target_horizon TEXT, note TEXT, added_at INTEGER)`;
    // Migration: user-settable target price per holding (added after initial release).
    try { this.sql`ALTER TABLE watchlist ADD COLUMN target_price REAL`; } catch { /* column exists */ }
    // Watchlist monitoring: snapshots to diff against, and the alerts we raise.
    this.sql`CREATE TABLE IF NOT EXISTS watch_snapshots (symbol TEXT PRIMARY KEY, rating TEXT, score REAL, valuation TEXT, price REAL, buy_below REAL, target REAL, stop REAL, filing_date TEXT, updated_at INTEGER)`;
    this.sql`CREATE TABLE IF NOT EXISTS alerts (id TEXT PRIMARY KEY, symbol TEXT, kind TEXT, severity TEXT, title TEXT, detail TEXT, created_at INTEGER, read INTEGER DEFAULT 0)`;
    // Re-analyze the watchlist daily (idempotent cron — safe to call on every wake).
    // 13:30 UTC ≈ US market open. The monitor diffs each holding and raises alerts.
    try {
      await this.schedule("30 13 * * 1-5", "monitorWatchlist");
    } catch {
      /* scheduling best-effort */
    }
  }

  async onRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    try {
      if (this.name === SECTOR_ENGINE) {
        return path.startsWith("/api/sectors") || path.startsWith("/api/markets") || path.startsWith("/api/backtest")
          ? await this.handleSectors(request, path, method)
          : new Response("not found", { status: 404 });
      }
      if (path === "/api/chat" && method === "POST") return await this.handleChat(request);
      if (path === "/api/conversations" && method === "GET") return this.listConversations();
      if (path === "/api/conversations" && method === "POST") return await this.createConversation(request);
      if (path.startsWith("/api/conversations/") && method === "GET")
        return this.getConversation(decodeURIComponent(path.split("/").pop()!));
      if (path.startsWith("/api/conversations/") && method === "DELETE")
        return this.deleteConversation(decodeURIComponent(path.split("/").pop()!));
      if (path === "/api/watchlist" && method === "GET") return await this.getWatchlist(url);
      if (path === "/api/watchlist" && method === "POST") return await this.addWatch(request);
      if (path === "/api/watchlist/target" && method === "POST") return await this.setTarget(request);
      if (path.startsWith("/api/watchlist/") && method === "DELETE")
        return this.removeWatch(decodeURIComponent(path.split("/").pop()!));
      if (path === "/api/alerts" && method === "GET") return this.listAlerts();
      if (path === "/api/alerts/read" && method === "POST") return this.markAlertsRead();
      if (path === "/api/alerts/run" && method === "POST") return await this.runMonitorNow();
      if (path === "/api/alerts/test" && method === "POST") {
        const sample = [{ id: crypto.randomUUID(), symbol: "TEST", kind: "rating", severity: "positive", title: "FinAgent email test", detail: "If you received this, email alerts are working end-to-end.", created_at: Date.now(), read: 0 }];
        const r = await sendAlertDigest(this.env, sample as any);
        return json(r);
      }
      return new Response("not found", { status: 404 });
    } catch (e: any) {
      return json({ error: String(e?.message ?? e) }, 500);
    }
  }

  // ----------------------------------------------------------- sector engine
  private sectorStore(): SectorStore {
    return {
      get: (k) => this.sql<{ v: string }>`SELECT v FROM sector_kv WHERE k = ${k}`[0]?.v ?? null,
      set: (k, v) => {
        this.sql`INSERT OR REPLACE INTO sector_kv (k, v, at) VALUES (${k}, ${v}, ${Date.now()})`;
      },
    };
  }

  private async kickSectorRefresh(): Promise<void> {
    if (startRefresh(this.sectorStore())) await this.schedule(1, "sectorStep");
  }

  async sectorStartRefresh(): Promise<void> {
    await this.kickSectorRefresh();
  }

  // One bounded slice of the refresh job; re-schedules itself until done.
  async sectorStep(): Promise<void> {
    if (await runStep(this.sectorStore())) await this.schedule(2, "sectorStep");
  }

  private async handleSectors(request: Request, path: string, method: string): Promise<Response> {
    const store = this.sectorStore();
    if (path === "/api/sectors/refresh" && method === "POST") {
      // Manual refreshes are rate-limited: the data only changes weekly and a
      // refresh makes ~600 upstream requests.
      const meta = store.get("meta");
      const last = meta ? (JSON.parse(meta) as { refreshedAt: number }).refreshedAt : 0;
      if (Date.now() - last < 6 * 3600_000) return json({ ok: false, reason: "refreshed recently", ...jobStatus(store) }, 429);
      await this.kickSectorRefresh();
      return json({ ok: true, ...jobStatus(store) });
    }
    if (path === "/api/sectors/universe") return json({ tickers: quoteUniverse(store) });
    // Callers may POST live quotes they fetched themselves (see sectorContext.ts).
    const body = method === "POST" ? ((await request.json().catch(() => ({}))) as { quotes?: Quotes }) : {};
    if (path.startsWith("/api/markets")) return this.handleMarkets(store, path, body.quotes ?? null);
    if (path === "/api/backtest") {
      const bt = await getBacktest(store, this.env);
      return bt ? json(bt.result) : json({ error: "backtest data not ready yet" }, 202);
    }
    const all = await analyzeAll(store, this.env, body.quotes ?? null);
    const job = jobStatus(store);
    if (!all) {
      if (!job.running) await this.kickSectorRefresh();
      return json({ status: "building", ...jobStatus(store), rows: [] }, path === "/api/sectors" ? 200 : 202);
    }
    if (path === "/api/sectors") {
      const rows = [...all.values()].map(summarize).sort((a, b) => (a.priceToValue ?? 9) - (b.priceToValue ?? 9));
      return json({ status: job.running ? "refreshing" : "ready", ...job, rows, asOf: new Date().toISOString() });
    }
    const id = decodeURIComponent(path.split("/").pop() ?? "").toUpperCase();
    const a = all.get(id) ?? all.get(indexForSymbol(id)?.id ?? "");
    return a ? json(a) : json({ error: `unknown index ${id}` }, 404);
  }

  // World → country → index drill-down. US = bottom-up SEC engine; India = NSE
  // official P/E history; other countries are listed as coming soon.
  private async handleMarkets(store: SectorStore, path: string, provided: Quotes | null): Promise<Response> {
    const parts = path.split("/").filter(Boolean).slice(2).map((p) => decodeURIComponent(p).toUpperCase()); // [code?, id?]
    const { quotes } = await resolveQuotes(store, provided).catch(() => ({ quotes: {} as Quotes }));
    const qmap = new Map(Object.entries(quotes));
    const [us, ...others] = await Promise.all([
      analyzeAll(store, this.env, quotes).catch(() => null),
      ...TOPDOWN_MARKETS.map((c) => analyzeMarket(store, this.env, c, qmap).catch(() => null)),
    ]);
    // Build missing data in the background — at most once every 6 hours, so a
    // persistently unreachable source can't trigger refresh loops.
    if ((!us || !indiaDataReady(store) || !asiaDataReady(store)) && !jobStatus(store).running) {
      // Keyed by data version: a release that adds new sources rebuilds once right away.
      const kickKey = `markets:kicked:${MARKETS_DATA_VERSION}`;
      const tried = Number(store.get(kickKey) ?? 0);
      if (!us || Date.now() - tried > 6 * 3600_000) {
        store.set(kickKey, String(Date.now()));
        await this.kickSectorRefresh();
      }
    }
    const byCountry: Record<string, Map<string, SectorAnalysis> | null> = { US: us, ...Object.fromEntries(TOPDOWN_MARKETS.map((c, i) => [c, others[i]])) };
    // Independent expert verification on every valuation (logged weekly).
    for (const m of Object.values(byCountry)) for (const a of m?.values() ?? []) applyCrossCheck(a, store, qmap);
    // All-in-one portfolio ETFs (XEQT, VGRO…) valued through their holdings; listed under World.
    const funds = analyzeFunds((sym) => getJson<FundHoldings>(store, `fund:${sym}`), byCountry, qmap);
    const rowsFor = (code: string) => {
      const all = byCountry[code];
      const base = all ? [...all.values()].map(summarize) : [];
      return rank(code === "WD" ? [...base, ...[...funds.values()].map(fundSummary)] : base);
    };
    const job = jobStatus(store);
    const rank = (rows: SectorSummary[]) => rows.sort((a, b) => (a.priceToValue ?? 9) - (b.priceToValue ?? 9));

    if (!parts.length) {
      const countries = COUNTRIES.map((c) => {
        const all = byCountry[c.code];
        const rows = rowsFor(c.code);
        const head = all?.get(c.headline);
        return {
          code: c.code, name: c.name, flag: c.flag, currency: c.currency, source: c.source,
          status: c.status === "soon" ? "soon" : all && rows.length ? "ready" : "building",
          headline: head ? summarize(head) : null,
          headlineLevel: head?.indexLevel ?? null, fairLevel: head?.fairIndexLevel ?? null,
          y10: head?.rates.treasury10y ?? null,
          count: rows.length,
          cheapest: rows.find((r) => r.id !== c.headline) ?? null,
          buyZone: rows.filter((r) => r.buyZone).length,
        };
      });
      return json({ countries, running: job.running, progress: job.progress, total: job.total, asOf: new Date().toISOString() });
    }
    // Valuation lookup by fund ticker (recommended ETF or alternative) — used by the portfolio builder.
    if (parts[0] === "LOOKUP") {
      const bySymbol: Record<string, { country: string; id: string; name: string; verdict: string; verdictKey: string; priceToValue: number | null; grade: string; buyZone: boolean }> = {};
      for (const [code, m] of Object.entries(byCountry)) {
        for (const a of m?.values() ?? []) {
          const row = { country: code, id: a.id, name: a.name, verdict: a.verdict, verdictKey: a.verdictKey, priceToValue: a.priceToValue, grade: a.quality.grade, buyZone: a.buyZone };
          for (const s of [a.etf.symbol, ...a.alternatives.map((x) => x.symbol), code === "US" ? a.id : ""]) if (s && s !== "—" && !bySymbol[s]) bySymbol[s] = row;
        }
      }
      for (const f of funds.values()) {
        bySymbol[f.symbol] = { country: "WD", id: f.id, name: f.name, verdict: f.lookThrough.verdict, verdictKey: f.lookThrough.verdictKey, priceToValue: f.lookThrough.fundPV, grade: "—", buyZone: false };
      }
      return json({ bySymbol });
    }
    if (parts[0] === "PVHISTORY") {
      const [code, id] = [parts[1] ?? "", parts[2] ?? ""];
      if (!/^[A-Z]{2,3}$/.test(code) || !/^[A-Z0-9_]{1,24}$/.test(id)) return json({ error: "bad request" }, 400);
      return json({ byYear: await pvHistory(store, this.env, code, id) });
    }
    const country = COUNTRIES.find((c) => c.code === parts[0]);
    if (!country) return json({ error: `unknown country ${parts[0]}` }, 404);
    const all = byCountry[country.code];
    if (parts.length === 1) {
      if (country.status === "soon") return json({ country, status: "soon", rows: [] });
      if (!all) return json({ country, status: "building", ...job, rows: [] });
      return json({ country, status: job.running ? "refreshing" : "ready", ...job, rows: rowsFor(country.code) });
    }
    if (country.code === "WD" && funds.has(parts[1])) return json(funds.get(parts[1]));
    const a = all?.get(parts[1]) ?? (country.code === "US" ? all?.get(indexForSymbol(parts[1])?.id ?? "") : undefined);
    if (!a) return json({ error: `unknown index ${parts[1]}` }, all ? 404 : 202);
    // Backtested track record for this index (past calls vs what happened next).
    const bt = await getBacktest(store, this.env).catch(() => null);
    if (bt) a.track = bt.calls.filter((c) => c.market === country.code && c.id === a.id).map((c) => ({ year: c.year, pv: c.pv, verdictKey: c.verdictKey, r3: c.r3, r5: c.r5 }));
    return json(a);
  }

  // ----------------------------------------------------------- conversations
  listConversations() {
    const rows = this.sql`SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC`;
    return json({ conversations: rows });
  }

  async createConversation(request: Request) {
    const { title } = (await request.json().catch(() => ({}))) as { title?: string };
    const id = crypto.randomUUID();
    const now = Date.now();
    this.sql`INSERT INTO conversations (id, title, created_at, updated_at) VALUES (${id}, ${title ?? "New chat"}, ${now}, ${now})`;
    return json({ id, title: title ?? "New chat" });
  }

  getConversation(id: string) {
    const rows = this.sql`SELECT role, content, created_at FROM messages WHERE conversation_id = ${id} ORDER BY created_at ASC`;
    return json({ messages: rows });
  }

  deleteConversation(id: string) {
    this.sql`DELETE FROM messages WHERE conversation_id = ${id}`;
    this.sql`DELETE FROM conversations WHERE id = ${id}`;
    return json({ ok: true });
  }

  // ----------------------------------------------------------- watchlist
  async addWatch(request: Request) {
    const { symbol, target_horizon, note, target_price } = (await request.json()) as {
      symbol: string;
      target_horizon?: string;
      note?: string;
      target_price?: number | null;
    };
    const r = resolveSymbol(symbol);
    const now = Date.now();
    // UPSERT so re-adding a symbol preserves an existing target_price (unless one
    // is explicitly supplied). INSERT OR REPLACE would wipe it.
    this.sql`INSERT INTO watchlist (symbol, asset_type, target_horizon, note, added_at, target_price)
      VALUES (${r.display}, ${r.assetType}, ${target_horizon ?? "both"}, ${note ?? ""}, ${now}, ${target_price ?? null})
      ON CONFLICT(symbol) DO UPDATE SET
        asset_type = excluded.asset_type,
        target_horizon = excluded.target_horizon,
        note = excluded.note`;
    if (target_price !== undefined) {
      this.sql`UPDATE watchlist SET target_price = ${target_price ?? null} WHERE symbol = ${r.display}`;
    }
    return json({ ok: true, symbol: r.display, asset_type: r.assetType });
  }

  // Set (or clear, with null) a user's target price for a holding.
  async setTarget(request: Request) {
    const { symbol, target_price } = (await request.json()) as { symbol: string; target_price: number | null };
    const sym = symbol.trim().toUpperCase();
    const tp = target_price == null || isNaN(Number(target_price)) ? null : Number(target_price);
    this.sql`UPDATE watchlist SET target_price = ${tp} WHERE symbol = ${sym}`;
    return json({ ok: true, symbol: sym, target_price: tp });
  }

  removeWatch(symbol: string) {
    this.sql`DELETE FROM watchlist WHERE symbol = ${symbol.toUpperCase()}`;
    return json({ ok: true });
  }

  async getWatchlist(url: URL) {
    const rows = this.sql<WatchItem>`SELECT symbol, asset_type, target_horizon, note, added_at, target_price FROM watchlist ORDER BY added_at DESC`;
    if (url.searchParams.get("analyze") !== "1") return json({ watchlist: rows });
    const earnings = await getEarnings(this.env, rows.map((w) => w.symbol)).catch(() => ({}) as Record<string, never>);
    const items = await Promise.all(
      rows.map(async (w) => {
        const e = earnings[w.symbol];
        const earn = e?.available && e.next ? { earnings_next: e.next, earnings_estimate: e.isEstimate } : {};
        try {
          const a = await analyzeSymbol(w.symbol);
          return {
            ...w,
            ...earn,
            price: a.quote.price,
            changePct: a.quote.changePct,
            stance: a.targets.stance,
            conviction: a.targets.conviction,
          };
        } catch {
          return { ...w, ...earn, error: true };
        }
      }),
    );
    return json({ watchlist: items });
  }

  // ----------------------------------------------------------- chat
  async handleChat(request: Request): Promise<Response> {
    const body = (await request.json()) as {
      conversationId?: string;
      symbol?: string;
      message: string;
      model?: string;
      market?: { country: string; id?: string }; // Indexes-tab chat scope
      portfolio?: { holdings: unknown; amount?: unknown; market?: unknown }; // Investment Portfolio chat scope
    };
    const now = Date.now();
    let conversationId = body.conversationId;
    if (!conversationId) {
      conversationId = crypto.randomUUID();
      this.sql`INSERT INTO conversations (id, title, created_at, updated_at) VALUES (${conversationId}, ${body.message.slice(0, 48)}, ${now}, ${now})`;
    }
    this.sql`INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (${crypto.randomUUID()}, ${conversationId}, 'user', ${body.message}, ${now})`;
    this.sql`UPDATE conversations SET updated_at = ${now} WHERE id = ${conversationId}`;

    // Ground the model with live, deterministic data for any detected symbol.
    const sym = body.market || body.portfolio ? null : body.symbol || detectSymbol(body.message);
    let dataBlock = "(no specific asset selected — answer generally and invite the user to pick a symbol for live analysis)";
    if (body.portfolio) {
      const mkt = body.portfolio.market === "IN" ? "IN" : "US";
      const holdings = parseHoldings(body.portfolio.holdings);
      const amount = clampAmount(Number(body.portfolio.amount));
      const [mine, rec] = await Promise.all([
        holdings ? analyzePortfolio(this.env, holdings, amount, mkt).catch(() => null) : Promise.resolve(null),
        recommended(this.env, mkt, amount).catch(() => null),
      ]);
      dataBlock = [
        mine ? portfolioToContext(mine) : "(the user hasn't built a portfolio yet)",
        ...(rec?.portfolios ?? []).map((p) => portfolioToContext(p.analysis, `RECOMMENDED: ${p.name} — ${p.author}`)),
        "Act as an experienced fund manager. Explain using this data; compare the user's portfolio with Dalio's All Weather and Buffett's approaches; never promise returns.",
      ].join("\n\n");
    } else if (body.market) {
      const ctx = await marketContext(this.env, String(body.market.country), body.market.id ? String(body.market.id) : undefined).catch(() => null);
      dataBlock = ctx ?? "(the index valuation data for this country is still loading — say so and invite the user to retry shortly)";
    } else if (sym) {
      // Fetch price analysis, fundamentals, news, and the blended fund-manager
      // conviction in parallel. Underlying fetches are cached, so conviction
      // (which reuses them) is cheap. This gives the model the full PM picture.
      const wantMacro = macroConfigured(this.env);
      const wantAnalyst = analystsConfigured(this.env);
      const [analysisRes, newsRes, scoreRes, convRes, macroRes, analystRes, earnRes, sectorRes] = await Promise.allSettled([
        analyzeSymbol(sym),
        getSymbolNews(sym),
        getScorecard(sym),
        getConviction(sym),
        wantMacro ? getMacro(this.env) : Promise.resolve(null),
        wantAnalyst ? getAnalystView(this.env, sym) : Promise.resolve(null),
        getEarningsDetail(this.env, sym),
        sectorContextFor(this.env, sym),
      ]);
      if (analysisRes.status === "fulfilled") {
        dataBlock = analysisToContext(analysisRes.value);
      } else {
        dataBlock = `(could not fetch live data for ${sym} right now)`;
      }
      if (convRes.status === "fulfilled") {
        dataBlock += `\n\n${convictionToContext(convRes.value)}`;
      }
      if (scoreRes.status === "fulfilled" && scoreRes.value.covered) {
        dataBlock += `\n\n${scorecardToContext(scoreRes.value)}`;
      }
      if (analystRes.status === "fulfilled" && analystRes.value && analystRes.value.available) {
        dataBlock += `\n\n${analystToContext(analystRes.value)}`;
      }
      if (earnRes.status === "fulfilled" && earnRes.value.available) {
        dataBlock += `\n\n${earningsToContext(earnRes.value)}`;
      }
      if (sectorRes.status === "fulfilled" && sectorRes.value) {
        dataBlock += `\n\n${sectorRes.value}`;
      }
      if (macroRes.status === "fulfilled" && macroRes.value && macroRes.value.available) {
        dataBlock += `\n\n${macroToContext(macroRes.value)}`;
      }
      if (newsRes.status === "fulfilled" && newsRes.value.articles.length) {
        dataBlock += `\n\n${newsToContext(newsRes.value)}`;
      }
    }

    const hist = this.sql<{ role: string; content: string }>`SELECT role, content FROM messages WHERE conversation_id = ${conversationId} ORDER BY created_at DESC LIMIT 12`;
    const history = hist.reverse().map((m) => ({ role: m.role as ChatMessage["role"], content: m.content }));
    const llmMessages: ChatMessage[] = [{ role: "system", content: withLiveData(dataBlock) }, ...history];

    const headers = {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-conversation-id": conversationId,
    };
    const persist = (text: string) => {
      if (!text.trim()) return;
      this.sql`INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (${crypto.randomUUID()}, ${conversationId}, 'assistant', ${text}, ${Date.now()})`;
      this.sql`UPDATE conversations SET updated_at = ${Date.now()} WHERE id = ${conversationId}`;
    };

    // Generate the full answer (non-streaming), then stream it to the client in
    // small chunks. This is deliberately NOT a passthrough of the model's SSE
    // stream: routing Workers AI streams (binding or gateway) through the Worker
    // proved to hang — the upstream stream never signals close, so the client
    // waited the full request timeout even though the text had arrived. A
    // non-streaming call returns a complete response we can persist and then
    // emit through textToChunkedStream, which terminates cleanly every time.
    const answer = await this.runModelText(llmMessages, body.model);
    const ok = !!(answer && answer.trim());
    const text = ok ? (answer as string) : buildFallback(sym, dataBlock);
    persist(text);
    const respHeaders: Record<string, string> = { ...headers };
    if (!ok) respHeaders["x-ai-error"] = "models unavailable";
    return new Response(textToChunkedStream(text), { headers: respHeaders });
  }

  // Generate the full chat answer (NON-streaming), then the caller emits it via
  // textToChunkedStream (which closes cleanly — no stream-passthrough hang).
  //
  // Primary path is the AI Gateway compat endpoint using the user's dynamic route
  // (dynamic/mydefaultroute → their chosen model, managed in the gateway). Kimi's
  // "thinking" mode is disabled so the token budget yields the answer. If the
  // gateway is unconfigured/unavailable, fall back to the native Workers AI
  // binding so chat never breaks. Returns the text, or null if everything fails.
  private async runModelText(
    messages: ChatMessage[],
    modelOverride?: string,
  ): Promise<string | null> {
    const selected = isAllowedModel(modelOverride) ? modelOverride : DEFAULT_MODEL;

    // 1) AI Gateway compat (honors the dynamic route + explicit model selections).
    if (gatewayConfigured(this.env)) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const t = await gatewayText(this.env, { model: selected, messages, stream: false, maxTokens: 1500 });
          if (t) return t;
          throw new Error("empty response");
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error(`gatewayText ${selected} attempt ${attempt + 1}:`, msg);
          if (!/5\d\d|capacity|429|rate|overload|temporarily|empty/i.test(msg)) break;
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      }
    }

    // 2) Native Workers AI binding fallback. dynamic/* has no binding equivalent,
    //    so map it to the configured Kimi default (or Llama if unset).
    const opts = this.env.AI_GATEWAY_ID ? { gateway: { id: this.env.AI_GATEWAY_ID } } : {};
    const bindingModel = selected.startsWith("@cf/")
      ? selected
      : this.env.AI_MODEL && this.env.AI_MODEL.startsWith("@cf/")
        ? this.env.AI_MODEL
        : "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
    const fallback = this.env.AI_FALLBACK_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
    const extract = (res: any): string => {
      const t = res?.response ?? res?.choices?.[0]?.message?.content ?? "";
      return String(t).replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    };
    const runBinding = async (model: string): Promise<string> => {
      const input: Record<string, unknown> = { messages, max_tokens: 1500 };
      if (/kimi|moonshot/i.test(model)) input.chat_template_kwargs = { thinking: false };
      return extract(await this.env.AI.run(model, input as any, opts as any));
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const t = await runBinding(bindingModel);
        if (t) return t;
        throw new Error("empty response");
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`AI.run ${bindingModel} attempt ${attempt + 1}:`, msg);
        if (!/capacity|3040|temporarily|429|rate|overload|empty/i.test(msg)) break;
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    if (fallback !== bindingModel) {
      try {
        const t = await runBinding(fallback);
        if (t) return t;
      } catch (e) {
        console.error(`AI.run fallback ${fallback}:`, e instanceof Error ? e.message : String(e));
      }
    }
    return null;
  }

  // ----------------------------------------------------------- alerts
  private listAlerts(): Response {
    const rows = this.sql`SELECT id, symbol, kind, severity, title, detail, created_at, read FROM alerts ORDER BY created_at DESC LIMIT 100`;
    const unread = this.sql<{ n: number }>`SELECT COUNT(*) as n FROM alerts WHERE read = 0`[0]?.n ?? 0;
    return json({ alerts: rows, unread });
  }

  private markAlertsRead(): Response {
    this.sql`UPDATE alerts SET read = 1 WHERE read = 0`;
    return json({ ok: true });
  }

  // Manual trigger (UI "refresh") — same logic as the scheduled monitor.
  private async runMonitorNow(): Promise<Response> {
    const n = await this.monitorWatchlist();
    return json({ ok: true, newAlerts: n });
  }

  private raiseAlert(symbol: string, kind: string, severity: string, title: string, detail: string) {
    this.sql`INSERT INTO alerts (id, symbol, kind, severity, title, detail, created_at, read) VALUES (${crypto.randomUUID()}, ${symbol}, ${kind}, ${severity}, ${title}, ${detail}, ${Date.now()}, 0)`;
  }

  // Scheduled daily (and on-demand): re-analyze every watchlist holding, diff it
  // against the last snapshot, and raise alerts on material changes. This is the
  // "agent keeps an eye on your holdings" loop.
  async monitorWatchlist(): Promise<number> {
    const runStart = Date.now();
    const holdings = this.sql<{ symbol: string; target_price: number | null }>`SELECT symbol, target_price FROM watchlist ORDER BY added_at DESC LIMIT 40`;
    let raised = 0;
    for (const h of holdings) {
      try {
        const c = await getConviction(h.symbol);
        const prevRows = this.sql<{
          rating: string; score: number; valuation: string; price: number; buy_below: number; target: number; stop: number;
        }>`SELECT rating, score, valuation, price, buy_below, target, stop FROM watch_snapshots WHERE symbol = ${h.symbol}`;
        const prev = prevRows[0];
        const price = c.price ?? null;
        const buyBelow = c.longTerm?.buyBelow ?? null;
        const target = c.shortTerm?.target ?? null;
        const stop = c.shortTerm?.stop ?? null;

        if (prev) {
          // Rating change (conviction upgrade/downgrade).
          if (prev.rating !== c.rating && c.rating !== "no data") {
            const up = c.score > (prev.score ?? 0);
            this.raiseAlert(h.symbol, "rating", up ? "positive" : "warning",
              `${h.symbol}: ${up ? "upgraded" : "downgraded"} to ${c.ratingLabel}`,
              `Conviction moved from ${prev.rating} to ${c.ratingLabel} (score ${prev.score}→${c.score}/100).`);
            raised++;
          }
          // Valuation flip.
          if (prev.valuation && c.valuation && prev.valuation !== c.valuation) {
            const good = c.valuation === "undervalued";
            this.raiseAlert(h.symbol, "valuation", good ? "positive" : "warning",
              `${h.symbol}: now ${c.valuation}`,
              `Valuation shifted from ${prev.valuation} to ${c.valuation}.`);
            raised++;
          }
          // Price crossing key levels.
          if (price != null && prev.price != null) {
            if (buyBelow != null && prev.price > buyBelow && price <= buyBelow) {
              this.raiseAlert(h.symbol, "price", "positive",
                `${h.symbol}: dropped into the buy zone`,
                `Price ${fmtNum(price)} is now at/below the accumulate-below level (${fmtNum(buyBelow)}).`);
              raised++;
            }
            if (target != null && prev.price < target && price >= target) {
              this.raiseAlert(h.symbol, "price", "info",
                `${h.symbol}: hit the short-term target`,
                `Price ${fmtNum(price)} reached the technical target (${fmtNum(target)}) — consider trimming.`);
              raised++;
            }
            if (stop != null && prev.price > stop && price <= stop) {
              this.raiseAlert(h.symbol, "price", "warning",
                `${h.symbol}: broke below the stop level`,
                `Price ${fmtNum(price)} fell through the technical stop (${fmtNum(stop)}).`);
              raised++;
            }
            // Big daily move.
            const movePct = ((price - prev.price) / prev.price) * 100;
            if (Math.abs(movePct) >= 8) {
              this.raiseAlert(h.symbol, "move", movePct > 0 ? "positive" : "warning",
                `${h.symbol}: ${movePct > 0 ? "up" : "down"} ${Math.abs(Math.round(movePct))}% since last check`,
                `Moved from ${fmtNum(prev.price)} to ${fmtNum(price)}.`);
              raised++;
            }
            // User-set target price crossed (either direction).
            const tp = h.target_price;
            if (tp != null) {
              const crossedUp = prev.price < tp && price >= tp;
              const crossedDown = prev.price > tp && price <= tp;
              if (crossedUp || crossedDown) {
                this.raiseAlert(h.symbol, "target", crossedUp ? "positive" : "warning",
                  `${h.symbol}: hit your target price of ${fmtNum(tp)}`,
                  `Price ${crossedUp ? "rose to" : "fell to"} ${fmtNum(price)}, crossing your target of ${fmtNum(tp)}.`);
                raised++;
              }
            }
          }
        }

        // Upsert snapshot.
        this.sql`INSERT OR REPLACE INTO watch_snapshots (symbol, rating, score, valuation, price, buy_below, target, stop, filing_date, updated_at)
          VALUES (${h.symbol}, ${c.rating}, ${c.score}, ${c.valuation ?? null}, ${price}, ${buyBelow}, ${target}, ${stop}, ${null}, ${Date.now()})`;
      } catch {
        /* per-symbol best-effort */
      }
    }

    // Email a single digest of everything raised this run (one email, not one
    // per alert — avoids inbox spam). No-ops cleanly if email isn't configured.
    if (raised > 0) {
      const fresh = this.sql<Alert>`SELECT id, symbol, kind, severity, title, detail, created_at, read FROM alerts WHERE created_at >= ${runStart} ORDER BY created_at ASC`;
      if (fresh.length) {
        const res = await sendAlertDigest(this.env, fresh as any);
        if (!res.sent) console.log("alert email not sent:", res.reason);
      }
    }
    return raised;
  }
}

function fmtNum(n: number): string {
  return n >= 1000 ? n.toLocaleString("en-US", { maximumFractionDigits: 0 }) : n.toFixed(2);
}

function detectSymbol(msg: string): string | null {
  const m = msg.toUpperCase();
  const known = ["GOLD", "SILVER", "BITCOIN", "ETHEREUM", "BTC", "ETH", "SOL", "XRP", "DOGE", "OIL", "COPPER", "PLATINUM", "SP500", "NASDAQ"];
  for (const k of known) if (m.includes(k)) return k;
  const dollar = msg.match(/\$([A-Za-z]{1,5})\b/);
  if (dollar) return dollar[1].toUpperCase();
  const ticker = msg.match(/\b([A-Z]{2,5})\b/);
  if (ticker && !["I", "A", "THE", "AND", "FOR", "BUY", "SELL", "WHY", "HOW"].includes(ticker[1])) return ticker[1];
  return null;
}

function buildFallback(sym: string | null, dataBlock: string): string {
  if (!sym) {
    return `Hi — I'm FinAgent. Pick a symbol (a stock like AAPL, an ETF, crypto like BTC, or a commodity like GOLD/SILVER) and I'll lay out the long-term value view and the short-term technical setup.\n\n${DISCLAIMER}`;
  }
  return `Here's the live, data-driven read on ${sym} (the AI narrator is briefly unavailable, so this is the computed analysis):\n\n${dataBlock}\n\n${DISCLAIMER}`;
}
