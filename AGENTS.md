# FinAgent — multi-asset AI investment analyst

## Live URLs
- https://finagent.mayurdemo.xyz (custom domain)
- https://finagent.workermayurdev.workers.dev (workers.dev)

## Stack
- Runtime: Cloudflare Workers + Durable Objects (Agents SDK)
- Frontend: React 19 + Vite + Tailwind 4 (`src/client/`)
- Backend: TypeScript Workers (`src/server/`)
- LLM: Kimi K2.6 via AI Gateway dynamic route (`dynamic/mydefaultroute`); Llama 3.3 70B fallback
- Data: SEC EDGAR (fundamentals), Yahoo Finance (prices/intraday), Coinbase/CoinGecko (crypto), Alternative.me (Fear & Greed index)
- Auth: Cloudflare Turnstile (gate) + cookie-based uid (per-user DO isolation)

## Build & deploy
Run from the project root (this directory):
```
npm install
npm run build          # runs: vite build
npx wrangler deploy -c dist/finagent/wrangler.json
```
Use `dist/finagent/wrangler.json`, NOT the source `wrangler.jsonc` — the Vite Cloudflare plugin generates the final deploy config in `dist/`.

## Key server modules (`src/server/`)
- `agent.ts` — StockChatAgent Durable Object (chat, watchlist, alerts, monitoring)
- `analyze.ts` — deterministic technical analysis engine
- `fundamentals.ts` — SEC EDGAR Buffett scorecard (sector-aware)
- `shariah.ts` — Clean Picks compliance engine
- `thesis.ts` — fund-manager conviction (4-pillar score)
- `daytrader.ts` — ORB day-trade setup + Time Machine (ported from day-trader-skill)
- `india.ts` — Indian market (Nifty 50 + Sensex 30 screeners, IST-aware ORB). Sensex list must be updated after each June/December BSE rebalance.
- `sectors.ts` — sector & index valuation engine (S&P 500, Dow, 11 SPDR sectors): SSGA holdings + SEC XBRL frames + Yahoo prices → 10-yr P/E history, earnings growth, normalized earnings, 3 fair-value methods, price-to-value verdict. Runs in a dedicated `StockChatAgent` instance named `__sector_engine__` (table `sector_kv`, weekly cron + chained `sectorStep` schedules) — deliberately NOT a new DO class, so deploys stay rollback-safe. `sectorContext.ts` = access helper; `xlsx.ts` = dependency-free xlsx reader.
- `world.ts` / `nse.ts` — Indexes tab: country catalogue + India top-down valuation from NSE's public daily archive (`nsearchives.nseindia.com/content/indices/ind_close_all_DDMMYYYY.csv`: official P/E, P/B, yield for every Nifty index since 2014). Pre-2021 P/E is spliced onto NSE's consolidated basis (changeover 30→31 Mar 2021). Routes: `/api/markets`, `/api/markets/:country`, `/api/markets/:country/:id` (served by the sector engine instance).
- `asia.ts` — official index valuation histories: China (CSI `csindex.com.cn` perf API: close + P/E, CSI 300/500/1000/SSE 50 + 10 CSI 300 sectors), Japan (Nikkei `indexes.nikkei.co.jp/en/nkave/statistics/dataload?list=per|pbr|dividend|daily`), Korea (KRX `data.krx.co.kr` MDCSTAT00702: KOSPI, KOSPI 200 + 11 sectors). `world.ts` runs one generic top-down engine for IN/CN/JP/KR. China has no FRED bond series → 2% estimate (flagged). HK/TW/CA/AU = 'soon' (no free official P/E history found).
- Indexes-tab chat: `/api/chat` with `market: {country, id}` grounds on `marketContext()` (all indexes in the country + selected detail).
- `experts.ts` / `crosscheck.ts` — independent expert cross-checks on every valuation: World PE Ratio (worldperatio.com monthly P/E series + valuation call; also the P/E history for HK/TW/CA/AU via EWH/EWT/EWC/EWA), Yahoo ETF trailing P/E, Prof. Damodaran's implied ERP (NYU Stern home page). Logged weekly per index (`xlog:<country>:<id>`); a material P/E disagreement adds a warning and removes the buy-zone badge.
- `backtest.ts` — replays the top-down engine as of each year-end 2012+ (no look-ahead) for IN/CN/JP/KR/HK/TW/CA/AU + a US proxy, compares with 3y/5y forward price returns. `/api/backtest`; per-index `track` on detail. Do NOT tune model parameters to the backtest (overfitting).
- World (code `WD`, first tile in Indexes): FTSE All-World (VT), Developed Europe/Pacific, EM, LatAm, UK/Germany/France/Switzerland via World PE Ratio + ETF prices. `experts.ts` `wpeClean()` rejects >25% one-month P/E jumps (provider glitches, e.g. Dec-2026 EM 14.4→4.2) and discloses them.
- `funds.ts` — all-in-one TSX ETFs (XEQT, VEQT, VGRO, XGRO) valued look-through: live holdings from Yahoo `topHoldings`, each underlying mapped to an engine valuation (US→S&P 500, Canada→MSCI Canada, EAFE→65% Europe + 35% Pacific, EM); bonds shown by yield and counted at fair value.
- `portfolio.ts` — Investment Portfolio tab (`PortfolioView.tsx`): recommended Dalio All Weather, Buffett 90/10 and valuation-aware "Buffett today" (T-bill reserve = 10% + ½ × (S&P or Nifty P/V − 1), capped 40%; tilts only to buy-zone sectors), plus a builder (`/api/portfolio/analyze`) with Yahoo monthly total-return backtests (annual rebalance, proxies for young funds, USD/INR conversion), risk contributions, Dalio season balance and a Buffett valuation lens. `/api/portfolio/recommended`, chat scope `portfolio`.
- `earnings.ts` — earnings calendar (Yahoo cookie+crumb session; Finnhub fallback for US)
- `macro.ts` / `analysts.ts` — FRED macro + Finnhub consensus; dormant until `FRED_API_KEY` / `FINNHUB_API_KEY` secrets are set
- `market.ts` — keyless price data (Yahoo, Coinbase, CoinGecko)
- `gateway.ts` — AI Gateway compat endpoint (non-streaming inference)
- `mcp.ts` — remote MCP server at `/mcp` (14 tools)

## Key client components (`src/client/`)
- `App.tsx` — main cockpit, 4 tabs: Analyze | Value Picks | Clean Picks | India
- `ConvictionCard.tsx` — fund-manager rating gauge
- `AnalysisCard.tsx` — technical targets
- `BuffettCard.tsx` — value scorecard with checklist
- `DayTradeCard.tsx` — ORB setup + Time Machine
- `CleanPicks.tsx` — compliance screener
- `IndiaMarket.tsx` — India indices + Nifty 50 screener
- `ValuePicks.tsx` — US value stock screener
- `Watchlist.tsx` — watchlist with target price alerts

## Rollback
- Git tag `pre-sector-analysis` = last version before the Sectors tab (live version `57011c8c`).
- Git tag `pre-index-analysis` = last version before the Indexes tab (live version `194293bd`).
- Git tag `pre-backtest-xcheck` = before backtest / expert cross-checks / HK-TW-CA-AU (live version `8f343a38`).
- Roll back live: `npx wrangler rollback <version-id>` (list with `npx wrangler deployments list`). Avoid new DO classes/migrations — they block rollback.

## Important constraints
- DO NOT use streaming model calls through the Worker — the stream never closes. Use `runModelText()` (non-streaming) in `agent.ts`; the answer is emitted via `textToChunkedStream()`, which terminates cleanly.
- Buffett scorecard (`fundamentals.ts`) = US SEC filers only. Indian/crypto/ETF symbols return `covered: false` gracefully.
- Chat model default = `dynamic/mydefaultroute` via AI Gateway compat. Fallback = `env.AI.run` with Llama 3.3 70B.
- Per-user isolation: each user gets their own StockChatAgent DO instance (addressed by uid cookie). Never share state across users.
- A disclaimer must appear on all recommendations: educational only, not financial advice.

## Cloudflare
- Account ID: 30b97f743cebd7c69d863c28a16489f5
- Zone (mayurdemo.xyz): 3b89b24dcbc9bb0230513d16ecf640e7
