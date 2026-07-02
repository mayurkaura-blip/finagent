// Deterministic analysis engine: turns a quote + candles into structured
// long-term (value/macro) and short-term (technical) targets, a stance, a
// conviction score, and human-readable signals. No LLM required — these numbers
// are reproducible and auditable. The LLM only narrates them later.

import { computeTechnicals } from "./indicators";
import { getChart } from "./market";
import { DISCLAIMER } from "./types";
import type { Analysis, Candle, Quote, Targets, Technicals } from "./types";

function round(n: number | null, dp = 2): number | null {
  if (n == null || !isFinite(n)) return null;
  const f = Math.pow(10, dp);
  return Math.round(n * f) / f;
}

function buildTargets(quote: Quote, t: Technicals, candles: Candle[]): Targets {
  const price = quote.price;
  const atr = t.atr14 ?? price * 0.02;
  const signalsUp = t.trend === "up";

  // --- Short-term (technical) ---
  // Entry near support / current, stop = entry - 1.5*ATR, target = +2R or resistance.
  const entry = round(t.support && price > t.support ? Math.max(t.support, price - atr) : price);
  const stop = round((entry ?? price) - 1.5 * atr);
  const risk = (entry ?? price) - (stop ?? price);
  const techTarget = round(
    t.resistance && t.resistance > (entry ?? price)
      ? Math.min(t.resistance, (entry ?? price) + 2 * risk)
      : (entry ?? price) + 2 * risk,
  );

  // --- Long-term (value/macro proxy) ---
  // Without fundamentals on the free tier we anchor a fair-value band on the
  // trailing trend (200-day mean) widened by realized volatility. For metals
  // this stands in as a macro-regime band. Clearly a heuristic, surfaced as such.
  const anchor = t.sma200 ?? t.sma50 ?? price;
  const vol = atr / price; // proxy for volatility
  const band = Math.min(Math.max(vol * 6, 0.08), 0.35); // 8%–35%
  const fairLow = round(anchor * (1 - band));
  const fairHigh = round(anchor * (1 + band));
  const buyBelow = round((fairLow ?? price) * 1.0); // margin of safety = bottom of band

  // --- Stance + conviction ---
  let score = 0;
  if (t.trend === "up") score += 1;
  if (t.trend === "down") score -= 1;
  if (t.rsi14 != null && t.rsi14 < 30) score += 1; // oversold
  if (t.rsi14 != null && t.rsi14 > 70) score -= 1; // overbought
  if (t.macd != null && t.macdSignal != null) score += t.macd > t.macdSignal ? 1 : -1;
  if (buyBelow != null && price <= buyBelow) score += 1; // below value band
  if (t.high52w && price >= t.high52w * 0.98) score -= 0; // near highs (neutral note)

  let stance: Targets["stance"];
  if (score >= 2) stance = "accumulate";
  else if (score === 1) stance = "hold";
  else if (score === 0) stance = "watch";
  else if (score === -1) stance = "reduce";
  else stance = "avoid";

  const conviction: Targets["conviction"] =
    Math.abs(score) >= 3 ? "high" : Math.abs(score) >= 2 ? "medium" : "low";

  const ltRationale =
    quote.assetType === "commodity"
      ? `Macro-regime band anchored on the 200-day mean (${round(anchor)}), widened by realized volatility. Precious-metals value is driven by real yields, USD, and safe-haven demand — confirm against the macro/news view.`
      : `Heuristic fair-value band anchored on the 200-day mean (${round(anchor)}) ± realized volatility. On the free data tier this is a trend-based proxy, not a fundamental DCF — treat as directional.`;

  const stRationale = `Entry near support/${round(entry)}, stop ${round(stop)} (1.5×ATR), target ${round(techTarget)} (≈2:1 reward:risk${t.resistance ? `, capped at resistance ${round(t.resistance)}` : ""}). Trend is ${t.trend}${t.rsi14 != null ? `, RSI ${round(t.rsi14, 0)}` : ""}.`;

  return {
    longTerm: { fairValueLow: fairLow, fairValueHigh: fairHigh, buyBelow, rationale: ltRationale },
    shortTerm: { entry, stop, target: techTarget, rationale: stRationale },
    conviction,
    stance,
    asOf: new Date().toISOString(),
  };
}

function buildSignals(quote: Quote, t: Technicals): string[] {
  const s: string[] = [];
  const p = quote.price;
  if (t.trend === "up") s.push("Uptrend: price above rising 50/200-day averages.");
  if (t.trend === "down") s.push("Downtrend: price below falling 50/200-day averages.");
  if (t.trend === "sideways") s.push("No clear trend — price is range-bound.");
  if (t.sma50 != null && t.sma200 != null) {
    if (t.sma50 > t.sma200) s.push("Golden-cross structure (50-day above 200-day).");
    else s.push("Death-cross structure (50-day below 200-day).");
  }
  if (t.rsi14 != null) {
    if (t.rsi14 < 30) s.push(`RSI ${Math.round(t.rsi14)} — oversold (potential bounce).`);
    else if (t.rsi14 > 70) s.push(`RSI ${Math.round(t.rsi14)} — overbought (extended).`);
    else s.push(`RSI ${Math.round(t.rsi14)} — neutral momentum.`);
  }
  if (t.macd != null && t.macdSignal != null) {
    s.push(t.macd > t.macdSignal ? "MACD bullish (above signal)." : "MACD bearish (below signal).");
  }
  if (t.high52w && p >= t.high52w * 0.98) s.push("Trading near 52-week highs.");
  if (t.low52w && p <= t.low52w * 1.02) s.push("Trading near 52-week lows.");
  return s;
}

export async function analyzeSymbol(raw: string): Promise<Analysis> {
  const { quote, candles } = await getChart(raw, "1y");
  const technicals = computeTechnicals(candles);
  const targets = buildTargets(quote, technicals, candles);
  const signals = buildSignals(quote, technicals);
  const spark = candles.slice(-90).map((c) => c.c);
  return {
    spark,
    quote: {
      ...quote,
      price: round(quote.price) ?? quote.price,
      changePct: round(quote.changePct) ?? quote.changePct,
    },
    technicals: {
      ...technicals,
      sma50: round(technicals.sma50),
      sma200: round(technicals.sma200),
      rsi14: round(technicals.rsi14, 1),
      macd: round(technicals.macd, 3),
      macdSignal: round(technicals.macdSignal, 3),
      atr14: round(technicals.atr14),
      support: round(technicals.support),
      resistance: round(technicals.resistance),
      high52w: round(technicals.high52w),
      low52w: round(technicals.low52w),
    },
    targets,
    signals,
    disclaimer: DISCLAIMER,
  };
}

// Compact text form used to ground the LLM (and as the offline fallback body).
export function analysisToContext(a: Analysis): string {
  const q = a.quote;
  const t = a.technicals;
  const tg = a.targets;
  return [
    `ASSET: ${q.name} (${q.symbol}) — ${q.assetType}`,
    `PRICE: ${q.price} ${q.currency} (${q.changePct >= 0 ? "+" : ""}${q.changePct}% today) as of ${q.asOf} via ${q.source}`,
    `TREND: ${t.trend}; SMA50 ${t.sma50}; SMA200 ${t.sma200}; RSI14 ${t.rsi14}; MACD ${t.macd}/${t.macdSignal}; ATR14 ${t.atr14}`,
    `RANGE: support ${t.support}, resistance ${t.resistance}, 52w ${t.low52w}–${t.high52w}`,
    `STANCE: ${tg.stance} (conviction ${tg.conviction})`,
    `LONG-TERM: fair value ${tg.longTerm.fairValueLow}–${tg.longTerm.fairValueHigh}, buy-below ${tg.longTerm.buyBelow}. ${tg.longTerm.rationale}`,
    `SHORT-TERM: entry ${tg.shortTerm.entry}, stop ${tg.shortTerm.stop}, target ${tg.shortTerm.target}. ${tg.shortTerm.rationale}`,
    `SIGNALS: ${a.signals.join(" ")}`,
  ].join("\n");
}
