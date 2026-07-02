// Fund-manager conviction engine. Fuses the four lenses — business quality
// (Buffett scorecard), valuation (margin of safety), technical/timing, and news
// sentiment — into ONE scored, reasoned thesis. Everything here is deterministic
// and reproducible; the LLM only narrates it in chat. This is what makes the
// agent reason like a sharp portfolio manager rather than four disconnected widgets.

import { analyzeSymbol } from "./analyze";
import { getScorecard } from "./fundamentals";
import { getSymbolNews } from "./news";
import { DISCLAIMER } from "./types";
import type { Conviction, ConvictionPillar } from "./types";

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
function round(n: number | null | undefined, dp = 1): number | null {
  if (n == null || !isFinite(n)) return null;
  const f = Math.pow(10, dp);
  return Math.round(n * f) / f;
}

export async function getConviction(symbol: string): Promise<Conviction> {
  const sym = symbol.trim().toUpperCase();
  const [aRes, sRes, nRes] = await Promise.allSettled([
    analyzeSymbol(sym),
    getScorecard(sym),
    getSymbolNews(sym),
  ]);
  const analysis = aRes.status === "fulfilled" ? aRes.value : null;
  const score = sRes.status === "fulfilled" ? sRes.value : null;
  const news = nRes.status === "fulfilled" ? nRes.value : null;

  if (!analysis) {
    return {
      symbol: sym,
      name: sym,
      score: 0,
      rating: "no data",
      ratingLabel: "No data",
      pillars: [],
      bull: [],
      bear: ["Couldn't fetch live market data for this symbol right now."],
      summary: "Live data is temporarily unavailable.",
      assetType: "equity",
      asOf: new Date().toISOString(),
      disclaimer: DISCLAIMER,
    };
  }

  const t = analysis.technicals;
  const q = analysis.quote;
  const fundamentalsCovered = !!score && score.covered;
  const bull: string[] = [];
  const bear: string[] = [];
  const pillars: ConvictionPillar[] = [];

  // ---- Technical / timing (always available) ----
  let techPts = 0;
  if (t.trend === "up") {
    techPts += 12;
    bull.push("Price is in a confirmed uptrend (above its 50- and 200-day averages).");
  } else if (t.trend === "sideways") {
    techPts += 6;
  } else {
    bear.push("Price is in a downtrend (below its key moving averages).");
  }
  if (t.rsi14 != null) {
    if (t.rsi14 < 30) {
      techPts += 6;
      bull.push(`Oversold (RSI ${Math.round(t.rsi14)}) — often a better entry point.`);
    } else if (t.rsi14 <= 60) techPts += 5;
    else if (t.rsi14 <= 70) techPts += 2;
    else {
      bear.push(`Overbought (RSI ${Math.round(t.rsi14)}) — extended in the short term.`);
    }
  }
  if (t.macd != null && t.macdSignal != null) {
    if (t.macd > t.macdSignal) {
      techPts += 7;
      bull.push("Momentum is positive (MACD above its signal line).");
    } else {
      bear.push("Momentum is fading (MACD below its signal line).");
    }
  }
  techPts = clamp(techPts, 0, 25);

  // ---- Sentiment / news (always available) ----
  let sentPts = 5;
  if (news && news.articles.length) {
    if (news.netSentiment === "positive") {
      sentPts = 9;
      bull.push("Recent news flow skews positive.");
    } else if (news.netSentiment === "negative") {
      sentPts = 2;
      bear.push("Recent news flow skews negative.");
    } else sentPts = 5;
    if (news.riskFlags > 0) {
      sentPts = clamp(sentPts - news.riskFlags, 0, 10);
      bear.push(`${news.riskFlags} headline(s) flag event/geopolitical risk.`);
    }
  }
  sentPts = clamp(sentPts, 0, 10);

  let total: number;
  let qualityPts = 0;
  let valuePts = 0;

  if (fundamentalsCovered && score) {
    // ---- Business quality (Buffett scorecard) ----
    const qScore = score.qualityScore ?? 0; // 0..5
    qualityPts = clamp((qScore / 5) * 35, 0, 35);
    if (score.grade === "A" || score.grade === "B") {
      bull.push(`High-quality business (grade ${score.grade}) — ${qualityReason(score)}.`);
    } else if (score.grade === "D" || score.grade === "F") {
      bear.push(`Business quality is weak (grade ${score.grade}).`);
    }

    // ---- Valuation (margin of safety) ----
    const mos = score.marginOfSafety;
    if (mos != null) {
      valuePts = clamp(15 + mos * 0.5, 0, 30);
      if (mos >= 20) bull.push(`Trades ~${Math.round(mos)}% below estimated fair value — a real margin of safety.`);
      else if (mos <= -15) bear.push(`Trades ~${Math.abs(Math.round(mos))}% above estimated fair value — stretched.`);
    } else {
      valuePts = 12;
    }

    total = qualityPts + valuePts + techPts + sentPts;
    pillars.push(
      { name: "Business quality", score: round(qualityPts)!, max: 35, detail: `Grade ${score.grade}, quality ${score.qualityScore ?? "?"}/5 (ROE ${score.metrics.roe ?? "?"}%${score.metrics.roic != null ? `, ROIC ${score.metrics.roic}%` : ""})` },
      { name: "Valuation", score: round(valuePts)!, max: 30, detail: score.marginOfSafety != null ? `${score.valuation}, margin of safety ${Math.round(score.marginOfSafety)}%` : score.valuation },
      { name: "Technical / timing", score: round(techPts)!, max: 25, detail: `Trend ${t.trend}${t.rsi14 != null ? `, RSI ${Math.round(t.rsi14)}` : ""}` },
      { name: "News sentiment", score: round(sentPts)!, max: 10, detail: news && news.articles.length ? `${news.netSentiment}${news.riskFlags ? `, ${news.riskFlags} risk flag(s)` : ""}` : "no recent headlines" },
    );
  } else {
    // Non-US-filing asset (crypto, commodity, ETF, foreign) — no fundamentals.
    // Score on technical + sentiment + trend strength, scaled to 100, and say so.
    const techScaled = (techPts / 25) * 60;
    const sentScaled = (sentPts / 10) * 20;
    // Trend-strength proxy: distance above/below 50-day, and 52w position.
    let momentum = 0;
    if (t.sma50 != null && q.price) {
      const above = (q.price - t.sma50) / t.sma50;
      momentum += clamp(above * 100, -10, 10) + 10; // 0..20
    } else momentum = 10;
    momentum = clamp(momentum, 0, 20);
    total = techScaled + sentScaled + momentum;
    pillars.push(
      { name: "Technical / timing", score: round(techScaled)!, max: 60, detail: `Trend ${t.trend}${t.rsi14 != null ? `, RSI ${Math.round(t.rsi14)}` : ""}` },
      { name: "Momentum", score: round(momentum)!, max: 20, detail: t.sma50 != null ? `vs 50-day avg` : "limited data" },
      { name: "News sentiment", score: round(sentScaled)!, max: 20, detail: news && news.articles.length ? news.netSentiment : "no recent headlines" },
    );
    bull.push(`${assetWord(q.assetType)} — judged on price action & sentiment (no company fundamentals apply).`);
  }

  total = clamp(total, 0, 100);
  const { rating, label } = rate(total);

  // Always include the live target levels in the reasoning surface.
  const lt = analysis.targets.longTerm;
  const st = analysis.targets.shortTerm;

  const summary = buildSummary(q.name || sym, total, label, fundamentalsCovered, score, bull, bear);

  return {
    symbol: sym,
    name: q.name || sym,
    assetType: q.assetType,
    price: q.price,
    score: Math.round(total),
    rating,
    ratingLabel: label,
    pillars,
    bull: bull.slice(0, 6),
    bear: bear.slice(0, 6),
    summary,
    longTerm: { fairValueLow: lt.fairValueLow, fairValueHigh: lt.fairValueHigh, buyBelow: lt.buyBelow },
    shortTerm: { entry: st.entry, stop: st.stop, target: st.target },
    fundamentalsCovered,
    grade: score?.covered ? score.grade : undefined,
    valuation: score?.covered ? score.valuation : undefined,
    asOf: new Date().toISOString(),
    disclaimer: DISCLAIMER,
  };
}

function qualityReason(s: any): string {
  const bits: string[] = [];
  if (s.metrics.roe != null) bits.push(`ROE ${s.metrics.roe}%`);
  if (s.metrics.grossMargin != null) bits.push(`${s.metrics.grossMargin}% gross margin`);
  if (s.metrics.fcf != null && s.metrics.fcf > 0) bits.push("positive free cash flow");
  return bits.slice(0, 3).join(", ") || "durable economics";
}

function assetWord(t: string): string {
  return t === "crypto" ? "Crypto asset" : t === "commodity" ? "Commodity" : t === "etf" ? "ETF" : t === "index" ? "Index" : "Asset";
}

function rate(score: number): { rating: Conviction["rating"]; label: string } {
  if (score >= 75) return { rating: "strong-buy", label: "Strong Buy" };
  if (score >= 60) return { rating: "buy", label: "Buy" };
  if (score >= 45) return { rating: "hold", label: "Hold / Watch" };
  if (score >= 30) return { rating: "reduce", label: "Reduce" };
  return { rating: "avoid", label: "Avoid" };
}

function buildSummary(
  name: string,
  score: number,
  label: string,
  covered: boolean,
  s: any,
  bull: string[],
  bear: string[],
): string {
  const lead = covered
    ? s?.stance === "buy-candidate"
      ? `${name} looks like a wonderful business at a fair price`
      : s?.valuation === "overvalued"
        ? `${name} is a quality business but richly priced`
        : `${name} scores ${score}/100 on a blended quality-and-value read`
    : `${name} is judged on price action and sentiment (no company fundamentals apply)`;
  return `${lead}. Conviction: ${label} (${score}/100). ${bull.length} factors support it, ${bear.length} give pause.`;
}

// Compact grounding for the chat agent.
export function convictionToContext(c: Conviction): string {
  return [
    `FUND-MANAGER CONVICTION (${c.name}, ${c.symbol}): ${c.ratingLabel} — composite ${c.score}/100.`,
    `  Pillars: ${c.pillars.map((p) => `${p.name} ${p.score}/${p.max}`).join("; ")}`,
    `  Bull: ${c.bull.join(" | ") || "—"}`,
    `  Bear: ${c.bear.join(" | ") || "—"}`,
  ].join("\n");
}
