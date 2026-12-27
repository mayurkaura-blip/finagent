// World index valuation: country catalogue + top-down valuation of India's
// indices from NSE's official P/E / P/B / dividend-yield history. Uses the same
// Buffett pipeline as the US sector engine (10-yr P/E history, normalized
// earnings, three fair-value methods, price-to-value verdict), expressed in
// index points: "Nifty 50 fair value ≈ 22,400 vs 25,280 today".

import {
  ERP, bondYields, clamp, getJson, mean, median, pct, rankText, robustTrend, round,
  type EtfInfo, type FairMethod, type HistoryRow, type QualityCheck, type Quote, type SectorAnalysis, type SectorStore, type VerdictKey, type Yields,
} from "./sectors";
import { INDIA_INDEXES, NSE_SWITCH, nseLookup, type IndiaIndexDef, type NseDay } from "./nse";
import { DISCLAIMER } from "./types";
import type { Env } from "./types";

export interface CountryDef {
  code: string;
  name: string;
  flag: string;
  currency: string;
  yieldSeries: string; // FRED 10-yr government bond series
  headline: string; // id of the benchmark index
  status: "live" | "soon";
  source: string;
}

export const COUNTRIES: CountryDef[] = [
  { code: "US", name: "United States", flag: "🇺🇸", currency: "USD", yieldSeries: "DGS10", headline: "SPY", status: "live", source: "SEC filings of every member, 12 yrs" },
  { code: "IN", name: "India", flag: "🇮🇳", currency: "INR", yieldSeries: "INDIRLTLT01STM", headline: "NIFTY50", status: "live", source: "NSE official index P/E, P/B & yield, since 2014" },
  { code: "JP", name: "Japan", flag: "🇯🇵", currency: "JPY", yieldSeries: "IRLTLT01JPM156N", headline: "N225", status: "soon", source: "Nikkei 225 members" },
  { code: "CN", name: "China", flag: "🇨🇳", currency: "CNY", yieldSeries: "", headline: "CSI300", status: "soon", source: "CSI 300 members" },
  { code: "HK", name: "Hong Kong", flag: "🇭🇰", currency: "HKD", yieldSeries: "", headline: "HSI", status: "soon", source: "Hang Seng members" },
  { code: "KR", name: "South Korea", flag: "🇰🇷", currency: "KRW", yieldSeries: "IRLTLT01KRM156N", headline: "KOSPI", status: "soon", source: "Largest KOSPI members" },
  { code: "TW", name: "Taiwan", flag: "🇹🇼", currency: "TWD", yieldSeries: "", headline: "TAIEX", status: "soon", source: "Largest TWSE members" },
  { code: "CA", name: "Canada", flag: "🇨🇦", currency: "CAD", yieldSeries: "IRLTLT01CAM156N", headline: "TSX60", status: "soon", source: "S&P/TSX 60 members" },
  { code: "AU", name: "Australia", flag: "🇦🇺", currency: "AUD", yieldSeries: "IRLTLT01AUM156N", headline: "ASX50", status: "soon", source: "S&P/ASX 50 members" },
];

const DAY = 86_400_000;
const verdictOf = (pv: number | null): { key: VerdictKey; label: string } => {
  const key: VerdictKey = pv == null ? "unknown" : pv < 0.7 ? "deep-value" : pv < 0.9 ? "undervalued" : pv <= 1.1 ? "fair" : pv <= 1.3 ? "overvalued" : "very-overvalued";
  return { key, label: { "deep-value": "Deep value", undervalued: "Undervalued", fair: "Fairly valued", overvalued: "Overvalued", "very-overvalued": "Significantly overvalued", unknown: "Not enough data" }[key] };
};
const pts = (x: number) => Math.round(x).toLocaleString("en-IN");

// ---------------------------------------------------------------- India (NSE, top-down)
let indiaCache: { key: string; at: number; byId: Map<string, SectorAnalysis> } | null = null;

export function indiaDataReady(store: SectorStore): boolean {
  return !!store.get("nse:latest") && !!store.get("nse:switch") && !!store.get(`nse:${new Date().getUTCFullYear() - 1}`);
}

export async function analyzeIndia(store: SectorStore, env: Env, quotes: Map<string, Quote>): Promise<Map<string, SectorAnalysis> | null> {
  const latest = getJson<NseDay>(store, "nse:latest");
  if (!latest) return null;
  const sw = getJson<{ pre: NseDay; post: NseDay }>(store, "nse:switch");
  const yields = await bondYields(env, "INDIRLTLT01STM", 0.07);
  // Recompute whenever an input changes (new trading day, splice data, live yields, quotes).
  const key = [latest.date, sw ? 1 : 0, yields.live ? 1 : 0, quotes.size ? 1 : 0].join(":");
  if (indiaCache && indiaCache.key === key && Date.now() - indiaCache.at < 15 * 60_000) return indiaCache.byId;
  const thisYear = new Date().getUTCFullYear();
  const years = Array.from({ length: thisYear - 2014 }, (_, i) => 2014 + i);
  const days = new Map(years.map((y) => [y, getJson<NseDay>(store, `nse:${y}`)]));
  const byId = new Map<string, SectorAnalysis>();
  for (const def of INDIA_INDEXES) {
    const a = analyzeTopDown(def, years, days, latest, yields, quotes, sw);
    if (a) byId.set(def.id, a);
  }
  indiaCache = { key, at: Date.now(), byId };
  return byId;
}

function analyzeTopDown(
  def: IndiaIndexDef,
  years: number[],
  days: Map<number, NseDay | null>,
  latest: NseDay,
  yields: Yields,
  quotes: Map<string, Quote>,
  sw: { pre: NseDay; post: NseDay } | null,
): SectorAnalysis | null {
  const cur = nseLookup(latest, def);
  if (!cur) return null;
  const [level, peNow] = cur;

  // Splice factor: consolidated ÷ standalone earnings at NSE's 31-Mar-2021 changeover.
  const pre = sw ? nseLookup(sw.pre, def) : null, post = sw ? nseLookup(sw.post, def) : null;
  let splice = 1;
  if (pre?.[1] && post?.[1]) {
    const f = post[0] / post[1] / (pre[0] / pre[1]);
    if (f > 0.7 && f < 1.6) splice = f;
  }

  // ---- history from year-end snapshots
  const history: HistoryRow[] = [];
  const roeBy: (number | null)[] = [];
  let prevEps: number | null = null, base: number | null = null;
  for (const y of years) {
    const r = nseLookup(days.get(y) ?? null, def);
    const adj = y <= NSE_SWITCH.lastYearBefore ? splice : 1; // restate pre-2021 years on the consolidated basis
    const pe = r?.[1] != null ? r[1] / adj : null, pb = r?.[2] ?? null;
    const eps = r && pe ? r[0] / pe : null;
    if (eps && base == null) base = eps;
    history.push({
      year: y,
      pe: pe != null ? round(pe, 1) : null,
      earnings: eps,
      growth: eps && prevEps ? round(eps / prevEps - 1, 4) : null,
      earningsIndex: eps && base ? round((eps / base) * 100, 1) : null,
      coverage: r ? 1 : 0,
      y10: yields.byYear[y] ?? null,
    });
    roeBy.push(pe && pb ? pb / pe : null);
    prevEps = eps ?? prevEps;
  }
  const lastRow = [...history].reverse().find((h) => h.earnings != null) ?? null;
  const epsNow = peNow ? level / peNow : null;
  const current = epsNow && peNow ? { marketCap: level, earningsTTM: epsNow, pe: round(peNow, 1)!, earningsYield: round(1 / peNow, 4)! } : null;

  // ---- statistics
  const peHist = history.slice(-10).map((h) => h.pe).filter((x): x is number => x != null);
  const medianPE = median(peHist);
  const pePercentile = current && peHist.length ? peHist.filter((p) => p <= current.pe).length / peHist.length : null;
  const ePts = history.slice(-11).filter((h) => h.earnings && h.earnings > 0).map((h) => [h.year, Math.log(h.earnings!)] as [number, number]);
  const fit = robustTrend(ePts);
  const trendGrowth = fit ? Math.exp(fit.b) - 1 : null;
  const avgE = (rows: HistoryRow[]) => mean(rows.map((r) => r.earnings).filter((x): x is number => x != null && x > 0));
  const endAvg = avgE(history.slice(-3)), startAvg = avgE(history.slice(-13, -10));
  const cagr10 = endAvg && startAvg ? (endAvg / startAvg) ** (1 / 10) - 1 : null;
  const ttmGrowth = epsNow && lastRow?.earnings ? epsNow / lastRow.earnings - 1 : null;
  const lastYear = years[years.length - 1];
  const tNow = lastYear + clamp((Date.parse(latest.date) - Date.UTC(lastYear, 11, 31)) / (365.25 * DAY), 0, 1);
  const trendNow = fit ? Math.exp(fit.a + fit.b * tNow) : null;
  const vsTrend = epsNow && trendNow ? epsNow / trendNow : null;

  // ---- fair earnings
  let fairEarnings: SectorAnalysis["fairEarnings"] = null;
  if (epsNow) {
    let normalized = epsNow;
    let rule = "Trailing earnings used as-is (not enough history for a reliable trend).";
    if (fit && trendNow && vsTrend) {
      const w = clamp(fit.r2, 0.25, 0.75);
      normalized = w * epsNow + (1 - w) * trendNow;
      const pos = Math.abs(vsTrend - 1) < 0.05 ? "in line with" : `${pct(Math.abs(vsTrend - 1), 0)} ${vsTrend > 1 ? "above" : "below"}`;
      rule = `Trailing index earnings (${epsNow.toFixed(0)} pts per unit) are ${pos} their 10-yr trend. Fair earnings = ${pct(w, 0)} current + ${pct(1 - w, 0)} trend, weighted by how steady this index's earnings have been (trend fit R² ${fit.r2.toFixed(2)}).`;
    }
    fairEarnings = { ttm: epsNow, trend: trendNow, normalized, vsTrend: round(vsTrend, 3), rule };
  }

  // ---- fair value: three methods (index points)
  const methods: FairMethod[] = [];
  const r = yields.now + ERP;
  const gT = clamp(yields.now - 0.015, 0.02, 0.06); // long-run nominal growth tied to local rates
  if (fairEarnings && fairEarnings.normalized > 0) {
    const En = fairEarnings.normalized;
    if (medianPE) methods.push({ key: "multiple", label: "Historical multiple", value: En * medianPE, impliedPE: medianPE, detail: `Fair earnings × 10-yr median P/E of ${medianPE.toFixed(1)}.` });
    const ownerRatio = def.financial ? 1 : 0.85;
    const gHist = [trendGrowth, cagr10].filter((x): x is number => x != null);
    const g0 = clamp(gHist.length ? Math.min(...gHist) : gT, 0, 0.12);
    const rr = Math.max(r, gT + 0.02);
    let oe = En * ownerRatio, pv = 0;
    for (let t = 1; t <= 10; t++) {
      oe *= 1 + (g0 + ((gT - g0) * (t - 1)) / 9);
      pv += oe / (1 + rr) ** t;
    }
    pv += (oe * (1 + gT)) / (rr - gT) / (1 + rr) ** 10;
    methods.push({
      key: "dcf", label: "Owner-earnings DCF", value: pv, impliedPE: pv / En,
      detail: `${def.financial ? "Owner earnings = fair earnings (financials)" : "Owner earnings = 85% of fair earnings (conservative; index data has no cash-flow figures)"}; growth ${pct(g0)} fading to ${pct(gT)} over 10 yrs; discounted at ${pct(rr)} (India 10-yr G-Sec ${pct(yields.now, 2)} + ${pct(ERP)} equity premium).`,
    });
    const spreads = history.slice(-10).filter((h) => h.pe && h.y10 != null).map((h) => 1 / h.pe! - h.y10!);
    const medSpread = median(spreads);
    if (yields.live && medSpread != null && spreads.length >= 5) {
      const fairEY = Math.max(0.025, yields.now + medSpread);
      methods.push({
        key: "rates", label: "Rate-adjusted multiple", value: En / fairEY, impliedPE: 1 / fairEY,
        detail: `Historically this index's earnings yield ran ${medSpread >= 0 ? "+" : ""}${(medSpread * 100).toFixed(1)} pts vs India's 10-yr G-Sec (median). Applied to today's ${pct(yields.now, 2)} → fair earnings yield ${pct(fairEY)} → fair P/E ${(1 / fairEY).toFixed(1)}.`,
      });
    }
  }
  // Banks & financials: Buffett values them on returns vs book value, not P/E.
  // Justified P/B = (normalized ROE − g) / (r − g), using the 10-yr median ROE.
  if (def.financial && cur[2] && fairEarnings && fairEarnings.normalized > 0) {
    const roeNorm = median(roeBy.slice(-10).filter((x): x is number => x != null));
    const rr = Math.max(r, gT + 0.02);
    if (roeNorm != null && roeNorm > gT) {
      const fairPB = (roeNorm - gT) / (rr - gT);
      const bvps = level / cur[2];
      methods.push({
        key: "pb", label: "Justified price-to-book", value: bvps * fairPB, impliedPE: (bvps * fairPB) / fairEarnings.normalized,
        detail: `For lenders, value comes from returns on book equity: 10-yr median ROE ${pct(roeNorm)} vs ${pct(rr)} required return and ${pct(gT)} long-run growth → fair P/B ${fairPB.toFixed(2)} (today ${cur[2].toFixed(2)}).`,
      });
    }
  }
  const values = methods.map((m) => m.value);
  const fairValue = values.length && epsNow ? { low: Math.min(...values), mid: median(values)!, high: Math.max(...values), fairPE: round(median(values)! / epsNow, 1)! } : null;
  const priceToValue = fairValue ? level / fairValue.mid : null;
  const verdict = verdictOf(priceToValue);

  // ---- quality (index-level: ROE = P/B ÷ P/E)
  const roeVals = roeBy.slice(-10).filter((x): x is number => x != null);
  const roeAvg = mean(roeVals);
  const roeNow = cur[1] && cur[2] ? cur[2] / cur[1] : null;
  const declines = history.slice(-10).filter((h) => h.growth != null && h.growth < 0).length;
  const checks: QualityCheck[] = [];
  const add = (label: string, status: QualityCheck["status"], detail: string) => checks.push({ label, status, detail });
  if (roeAvg != null) add("High returns on equity", roeAvg >= 0.15 ? "pass" : roeAvg >= 0.1 ? "partial" : "fail", `10-yr average ROE ${pct(roeAvg)} (today ${pct(roeNow)})`);
  if (roeAvg != null && roeNow != null) add("Stable returns", roeNow >= roeAvg * 0.85 ? "pass" : roeNow >= roeAvg * 0.65 ? "partial" : "fail", `Today's ROE is ${pct(roeNow / roeAvg, 0)} of its 10-yr average`);
  add("Consistent earnings", declines <= 2 ? "pass" : declines <= 4 ? "partial" : "fail", `${declines} down year${declines === 1 ? "" : "s"} in the last 10`);
  if (trendGrowth != null) add("Growing earnings", trendGrowth >= 0.09 ? "pass" : trendGrowth >= 0.05 ? "partial" : "fail", `Trend earnings growth ${pct(trendGrowth)}/yr (India's nominal economy grows ~10%/yr)`);
  const score = checks.length ? checks.reduce((s, c) => s + (c.status === "pass" ? 1 : c.status === "partial" ? 0.5 : 0), 0) / checks.length : 0;
  const grade = score >= 0.8 ? "A" : score >= 0.6 ? "B" : score >= 0.4 ? "C" : "D";

  // ---- flags & reasons
  const flags: SectorAnalysis["flags"] = [];
  if (vsTrend != null && vsTrend > 1.25) flags.push({ level: "warn", text: `Earnings are ${pct(vsTrend - 1, 0)} above their 10-yr trend — profits may be near a cyclical peak, so a low P/E can be a value trap.` });
  if (vsTrend != null && vsTrend < 0.8) flags.push({ level: "info", text: `Earnings are ${pct(1 - vsTrend, 0)} below trend — possibly a cyclical trough; the valuation assumes a recovery toward trend.` });
  if (trendGrowth != null && trendGrowth < 0) flags.push({ level: "warn", text: "The 10-yr earnings trend is declining." });
  if (roeAvg != null && roeNow != null && roeNow < roeAvg * 0.75) flags.push({ level: "warn", text: `Returns on equity are deteriorating (${pct(roeNow)} today vs ${pct(roeAvg)} average).` });
  if (fairValue && fairValue.high / fairValue.low > 1.6) flags.push({ level: "info", text: "The three valuation methods disagree widely — treat the fair value as a broad range." });
  if (peHist.length < 8) flags.push({ level: "info", text: `Only ${peHist.length} years of P/E history are available for this index.` });
  if (!yields.live) flags.push({ level: "warn", text: "Live India bond yield unavailable — using a 7% default; the rate-adjusted method is skipped." });
  flags.push({
    level: "info",
    text: `Source: NSE's official index P/E (trailing, free-float). NSE switched from standalone to consolidated earnings on 31 Mar 2021${splice !== 1 ? `; earlier years are restated onto the consolidated basis using NSE's own changeover (earnings ×${splice.toFixed(2)} for this index)` : ""}.`,
  });
  flags.push({ level: "info", text: "Values are in rupees — for a USD-based investor, currency moves add risk and return." });

  const reasons: string[] = [];
  if (priceToValue != null && fairValue) {
    reasons.push(
      priceToValue < 1
        ? `You pay about ${Math.round(priceToValue * 100)} paise for each ₹1 of estimated value — a ${pct(1 - priceToValue, 0)} discount (fair level ≈ ${pts(fairValue.mid)} vs ${pts(level)} today).`
        : `You pay about ₹${priceToValue.toFixed(2)} for each ₹1 of estimated value — a ${pct(priceToValue - 1, 0)} premium (fair level ≈ ${pts(fairValue.mid)} vs ${pts(level)} today).`,
    );
  }
  if (current && medianPE) reasons.push(`P/E is ${current.pe.toFixed(1)} vs a 10-yr median of ${medianPE.toFixed(1)}${pePercentile != null ? ` — ${rankText(pePercentile, peHist.length)}` : ""}.`);
  if (trendGrowth != null) reasons.push(`Index earnings have grown ~${pct(trendGrowth)}/yr${lastRow?.growth != null ? `; last calendar year ${lastRow.growth >= 0 ? "+" : ""}${pct(lastRow.growth)}` : ""}${ttmGrowth != null ? `, since then ${ttmGrowth >= 0 ? "+" : ""}${pct(ttmGrowth)}` : ""}.`);
  if (current && fairEarnings) {
    const ey = fairEarnings.normalized / level;
    reasons.push(`Fair earnings yield is ${pct(ey)} vs ${pct(yields.now, 2)} on India's 10-yr government bond — ${ey > yields.now ? "stocks out-earn bonds" : "bonds out-yield this index's earnings"} (interest rates act like gravity on valuations).`);
  }
  reasons.push(`Quality grade ${grade}: ${checks.filter((c) => c.status === "pass").map((c) => c.label.toLowerCase()).join(", ") || "few quality checks passed"}.`);

  const confidence: SectorAnalysis["confidence"] =
    peHist.length < 6 || methods.length < 2 ? "low" : peHist.length >= 9 && methods.length >= 3 && (!fairValue || fairValue.high / fairValue.low <= 1.6) ? "high" : "medium";
  // Buy zone demands a margin of safety the methods broadly agree on (high ÷ low ≤ 2).
  const buyZone = priceToValue != null && priceToValue <= 0.9 && grade !== "D" && !flags.some((f) => f.level === "warn") && confidence !== "low" && (!fairValue || fairValue.high / fairValue.low <= 2);

  const q = def.etf ? quotes.get(def.etf.symbol) : undefined;
  const etf: EtfInfo = def.etf
    ? { symbol: def.etf.symbol, name: q?.name ?? def.etf.symbol, price: q?.price ?? null, expenseRatio: def.etf.ter, aum: null, dollarVolume: q?.dollarVol ?? null, recommended: true }
    : { symbol: "—", name: "No liquid ETF — use an index mutual fund", price: null, expenseRatio: null, aum: null, dollarVolume: null, recommended: false };

  return {
    id: def.id, name: def.name, kind: def.kind, blurb: def.blurb,
    country: "IN", currency: "INR", unit: "index", method: "Top-down: NSE official index P/E, P/B & dividend yield (year-end snapshots since 2014)",
    indexLevel: level, fairIndexLevel: fairValue?.mid ?? null,
    etf, alternatives: [],
    constituents: 0, coverage: 1, holdingsAsOf: latest.date,
    current,
    history,
    stats: {
      medianPE: round(medianPE, 1), avgPE: round(mean(peHist), 1), minPE: peHist.length ? Math.min(...peHist) : null, maxPE: peHist.length ? Math.max(...peHist) : null,
      pePercentile: round(pePercentile, 2), peYears: peHist.length,
      cagr10: round(cagr10, 4), trendGrowth: round(trendGrowth, 4), trendR2: round(fit?.r2, 2), lastYoY: lastRow?.growth ?? null, ttmGrowth: round(ttmGrowth, 4),
    },
    fairEarnings,
    methods: methods.map((m) => ({ ...m, impliedPE: round(m.impliedPE, 1)! })),
    fairValue,
    priceToValue: round(priceToValue, 3),
    discount: priceToValue != null ? round(1 - priceToValue, 3) : null,
    centsPerDollar: priceToValue != null ? Math.round(priceToValue * 100) : null,
    etfFairPrice: priceToValue && etf.price ? round(etf.price / priceToValue, 2) : null,
    verdict: verdict.label, verdictKey: verdict.key, buyZone, reasons, flags,
    quality: { grade, score: round(score, 2)!, roe: round(roeNow, 4), roeAvg: round(roeAvg, 4), netMargin: null, cashConversion: null, checks },
    rates: { treasury10y: yields.now, erp: ERP, discountRate: r, live: yields.live },
    confidence,
    dataAsOf: { fundamentalsThrough: lastYear, prices: latest.date, refreshedAt: new Date().toISOString() },
    disclaimer: DISCLAIMER,
  };
}
