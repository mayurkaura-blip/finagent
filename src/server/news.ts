// News & geopolitics layer (keyless).
//  - Per-symbol headlines: Yahoo Finance search news
//  - Macro / geopolitics: GDELT global event database (rate-limited → cached hard)
//  - Sentiment: fast keyword scoring (no token cost), aggregated per symbol
// All numbers/headlines are real; sentiment is a transparent heuristic the agent
// can reason over alongside the deterministic price analysis.

import type { NewsArticle, NewsResult, Sentiment } from "./types";

const UA =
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

// ---------------------------------------------------------------- sentiment
// Transparent keyword lexicon. Each headline scored by net (bull − bear) hits;
// risk words flag event/geopolitical risk without moving the bull/bear score.
const BULL = [
  "surge", "soar", "rally", "jump", "beat", "beats", "gain", "gains", "upgrade", "upgraded",
  "outperform", "record", "bullish", "rise", "rises", "climb", "climbs", "profit", "growth",
  "strong", "boost", "boosted", "optimistic", "breakthrough", "wins", "approval", "approved",
  "soars", "rallies", "tops", "raised", "buyback", "dividend", "expands", "partnership", "demand",
];
const BEAR = [
  "plunge", "plunges", "crash", "crashes", "fall", "falls", "drop", "drops", "miss", "misses",
  "downgrade", "downgraded", "loss", "losses", "decline", "declines", "bearish", "slump", "weak",
  "cut", "cuts", "layoff", "layoffs", "lawsuit", "probe", "warning", "warns", "fear", "fears",
  "selloff", "sell-off", "tumble", "tumbles", "slide", "slides", "concern", "concerns", "recession",
  "bankruptcy", "default", "fraud", "halt", "halts", "plummet", "sinks", "slashes", "downturn",
];
const RISK = [
  "war", "sanction", "sanctions", "tariff", "tariffs", "conflict", "attack", "election",
  "crisis", "inflation", "rate hike", "rate cut", "fed", "geopolitical", "shutdown", "ban",
  "escalation", "missile", "strike", "embargo", "opec", "central bank", "default",
];

function scoreHeadline(text: string): { sentiment: Sentiment; score: number; risk: boolean } {
  const t = ` ${text.toLowerCase()} `;
  let bull = 0;
  let bear = 0;
  for (const w of BULL) if (t.includes(` ${w}`)) bull++;
  for (const w of BEAR) if (t.includes(` ${w}`)) bear++;
  const risk = RISK.some((w) => t.includes(w));
  const net = bull - bear;
  const sentiment: Sentiment = net > 0 ? "positive" : net < 0 ? "negative" : "neutral";
  return { sentiment, score: net, risk };
}

// ---------------------------------------------------------------- Yahoo news
export async function getSymbolNews(rawSymbol: string, limit = 8): Promise<NewsResult> {
  const symbol = rawSymbol.trim().toUpperCase();
  return cached(`news:${symbol}:${limit}`, 10 * 60_000, async () => {
    let articles: NewsArticle[] = [];
    try {
      const r = await fetch(
        `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
          symbol,
        )}&newsCount=${limit}&quotesCount=0&enableFuzzyQuery=false`,
        { headers: { "User-Agent": UA, Accept: "application/json" } },
      );
      if (r.ok) {
        const json = (await r.json()) as any;
        const news = Array.isArray(json?.news) ? json.news : [];
        articles = news.slice(0, limit).map((n: any) => {
          const s = scoreHeadline(n.title || "");
          return {
            title: n.title || "",
            publisher: n.publisher || "",
            link: n.link || "",
            time: Number(n.providerPublishTime || 0) * 1000,
            sentiment: s.sentiment,
            score: s.score,
            risk: s.risk,
            relatedTickers: Array.isArray(n.relatedTickers) ? n.relatedTickers.slice(0, 6) : [],
          } as NewsArticle;
        });
      }
    } catch {
      /* best-effort */
    }
    return summarize(symbol, articles);
  });
}

// ---------------------------------------------------------------- GDELT macro
export async function getMacroNews(query: string, limit = 6): Promise<NewsResult> {
  // GDELT rate-limits ~1 req / 5s → cache hard (20 min) and keep to a single call.
  return cached(`macro:${query}:${limit}`, 20 * 60_000, async () => {
    let articles: NewsArticle[] = [];
    try {
      const r = await fetch(
        `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(
          query,
        )}&mode=artlist&format=json&maxrecords=${limit}&sort=datedesc&timespan=3d`,
        { headers: { "User-Agent": UA, Accept: "application/json" } },
      );
      if (r.ok) {
        const text = await r.text();
        let json: any = {};
        try {
          json = JSON.parse(text);
        } catch {
          json = {};
        }
        const arts = Array.isArray(json?.articles) ? json.articles : [];
        articles = arts.slice(0, limit).map((a: any) => {
          const s = scoreHeadline(a.title || "");
          return {
            title: a.title || "",
            publisher: a.domain || a.sourcecountry || "",
            link: a.url || "",
            time: a.seendate ? Date.parse(a.seendate.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, "$1-$2-$3T$4:$5:$6Z")) || 0 : 0,
            sentiment: s.sentiment,
            score: s.score,
            risk: s.risk,
            relatedTickers: [],
          } as NewsArticle;
        });
      }
    } catch {
      /* best-effort — GDELT is optional */
    }
    return summarize(query, articles);
  });
}

// ---------------------------------------------------------------- aggregate
function summarize(subject: string, articles: NewsArticle[]): NewsResult {
  const total = articles.reduce((a, n) => a + n.score, 0);
  const pos = articles.filter((n) => n.sentiment === "positive").length;
  const neg = articles.filter((n) => n.sentiment === "negative").length;
  const riskCount = articles.filter((n) => n.risk).length;
  const net: Sentiment = total > 0 ? "positive" : total < 0 ? "negative" : "neutral";
  return {
    subject,
    articles,
    netSentiment: net,
    netScore: total,
    positive: pos,
    negative: neg,
    riskFlags: riskCount,
    asOf: new Date().toISOString(),
    source: "Yahoo Finance / GDELT",
  };
}

// Compact text form to ground the LLM (added to the chat data block).
export function newsToContext(n: NewsResult): string {
  if (!n.articles.length) return `RECENT NEWS (${n.subject}): none found.`;
  const lines = n.articles
    .slice(0, 6)
    .map((a) => {
      const tag = a.sentiment === "positive" ? "+" : a.sentiment === "negative" ? "-" : "~";
      const risk = a.risk ? " [risk]" : "";
      return `  [${tag}]${risk} ${a.title} (${a.publisher})`;
    })
    .join("\n");
  return `RECENT NEWS & SENTIMENT (${n.subject}) — net ${n.netSentiment} (score ${n.netScore}, ${n.positive} pos / ${n.negative} neg, ${n.riskFlags} risk flags) as of ${n.asOf}:\n${lines}`;
}
