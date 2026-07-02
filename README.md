# FinAgent 🎩📈

A multi-asset **AI investment analyst**, built and deployed **entirely on Cloudflare**. FinAgent reasons like a sharp fund manager — fusing fundamental (Buffett-style), technical, macro, and news-sentiment analysis into one conviction-rated thesis for any stock, ETF, crypto, or commodity.

**Live:** https://finagent.mayurdemo.xyz

> Educational information only — not financial advice and not from a registered investment adviser.

---

## What it does

- **Fund-manager conviction** — a blended 0–100 rating (Strong Buy → Avoid) across four weighted pillars: business quality, valuation, technical timing, and news sentiment, with an auto-generated bull/bear case.
- **Buffett-style value scorecard** — grade A–F from real SEC EDGAR 10-K filings: ROE/ROIC, margins, debt, free cash flow, intrinsic value & margin of safety. Sector-aware (handles banks, REITs, negative-equity buyback names).
- **Technical analysis** — SMA/RSI/MACD/ATR, support/resistance, and short-term entry/stop/target levels.
- **Filings & earnings intelligence** — pulls the latest 10-K/10-Q and summarizes *what changed*, management tone, and key risks in plain English.
- **News & sentiment** — per-symbol headlines with sentiment scoring and geopolitical-risk flags.
- **Value Picks screener** — ranks a curated universe of quality companies by quality + margin of safety.
- **Personalized watchlists** across all asset classes, with **daily automated monitoring** and **email alerts** (rating changes, valuation flips, price levels hit, big moves).
- **Conversational chat** with streaming responses and persistent, per-user history.
- **Fear & Greed index**, multi-asset symbol search, and a polished dark cockpit UI.

---

## Built on Cloudflare

| Layer | Cloudflare product | Role |
|---|---|---|
| Compute | **Workers** | Serves the API, routing, and all app logic at the edge |
| Frontend hosting | **Workers Static Assets** | React SPA on the same origin as the API |
| Stateful AI agent | **Agents SDK** on **Durable Objects** | One isolated stateful object per user (chat, watchlist, alerts) |
| Per-user storage | **Durable Object SQLite** | Chat history, watchlists, alert snapshots |
| LLM inference | **Workers AI** (Kimi K2, Llama 3.3 fallback) | Investment reasoning on Cloudflare's GPU network |
| Scheduled jobs | **Cron Triggers** | Daily watchlist re-analysis + alerting |
| Email | **Email Routing** (`send_email` binding) | Watchlist alert digests to the user's inbox |
| Hosting/DNS/TLS | **Custom Domains** | `finagent.mayurdemo.xyz`, auto DNS + TLS |

### Secured by Cloudflare
- **Turnstile** — privacy-first human verification on the login gate (verified server-side).
- **WAF** — OWASP Core, Cloudflare Managed, and Exposed-Credentials rulesets.
- **Bot Management** + **always-on DDoS protection**.
- **Automatic TLS**, per-user data isolation via Durable Objects, and secrets stored via `wrangler secret` (never in code).

---

## Data sources (keyless / public)
- **SEC EDGAR** — fundamentals & filings (10-K/10-Q).
- **Yahoo Finance** — equities, ETFs, indices, commodities (gold/silver) prices & history.
- **Coinbase / CoinGecko** — crypto prices.
- **Alternative.me** — crypto Fear & Greed index.
- **Yahoo / GDELT** — news & geopolitical events.

External market data is *not* a Cloudflare product; an optional `MARKET_API_KEY` seam exists for upgrading to a paid provider (FMP/Finnhub/etc.).

---

## Project structure

```
src/
  server/            # Cloudflare Worker + Durable Object (the backend)
    index.ts         #   Worker entry: routing, Turnstile gate, stateless data APIs
    agent.ts         #   StockChatAgent Durable Object: chat, watchlist, monitoring
    thesis.ts        #   Fund-manager conviction engine (4-pillar synthesis)
    fundamentals.ts  #   SEC EDGAR + sector-aware Buffett scorecard
    filings.ts       #   10-K/10-Q fetch + AI summary
    analyze.ts       #   Technical analysis + target levels
    indicators.ts    #   SMA/RSI/MACD/ATR math
    market.ts        #   Keyless price data (Yahoo/Coinbase/CoinGecko)
    news.ts          #   News + keyword sentiment
    email.ts         #   Alert digest email (send_email binding)
    personas.ts      #   Portfolio-manager system prompt
    turnstile.ts     #   Turnstile server-side verification
    stream.ts        #   SSE stream parsing (Kimi + Llama formats)
    types.ts         #   Shared types
  client/            # React frontend (Vite + Tailwind)
    App.tsx, components/, lib/
wrangler.jsonc       # Cloudflare bindings & config
```

---

## Develop & deploy

```bash
npm install

# Local dev (note: Workers AI runs remotely; needs a Cloudflare API token)
npm run dev

# Deploy to your Cloudflare account
npx wrangler deploy
```

**Bindings/secrets to configure** (`wrangler.jsonc` + `wrangler secret put`):
- `AI` (Workers AI), `STOCK_AGENT` (Durable Object), `ASSETS` (static assets)
- `SEND_EMAIL` (Email Routing binding), `ALERT_EMAIL`, `EMAIL_FROM`
- `TURNSTILE_SITEKEY` (var) + `TURNSTILE_SECRET_KEY` (secret)
- `AI_MODEL`, `AI_FALLBACK_MODEL`

---

*Built as a demonstration of how full-stack, AI-powered applications are built and secured on Cloudflare.*
