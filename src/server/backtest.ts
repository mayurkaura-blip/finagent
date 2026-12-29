// Backtest: re-run the exact top-down valuation engine "as of" past year-ends —
// using only data that existed then — and compare its calls with what each
// index actually did over the following 3 and 5 years.
//
// Coverage: India, China, Japan, Korea (official P/E histories), Hong Kong,
// Taiwan, Canada, Australia (World PE Ratio + MSCI ETFs) and the US S&P 500 /
// Dow / 11 sectors re-valued top-down from World PE Ratio's P/E history (a proxy:
// the live US view is bottom-up from SEC filings, which can't be replayed).
// Returns are price returns (dividends excluded) in each index's own terms.

import { bondYields, getJson, median, mean, round, type SectorStore, type VerdictKey, type Yields } from "./sectors";
import { MARKETS, TOPDOWN_MARKETS, analyzeTopDown, marketSeries } from "./world";
import type { Env } from "./types";

export interface BacktestCall {
  market: string; id: string; name: string; kind: string; year: number;
  pv: number; verdictKey: VerdictKey; buyZone: boolean; pe: number; peVsMedian: number | null;
  r3: number | null; r5: number | null; // annualized forward price returns
}
interface Bucket { label: string; n: number; mean: number | null; median: number | null; positive: number | null }
export interface BacktestResult {
  generatedAt: string;
  years: [number, number];
  calls: number;
  indexes: number;
  markets: string[];
  horizons: Record<"r3" | "r5", {
    buckets: Bucket[];
    spreadCheapVsExpensive: number | null; // annualized return gap
    rankIC: number | null; // mean yearly Spearman(−P/V, forward return)
    rankICPositiveYears: string; // e.g. "6 of 8"
    naiveIC: number | null; // same for plain P/E ÷ median P/E
    hitRateCheap: number | null; // share of cheap calls beating that year's median index
    hitRateExpensive: number | null; // share of expensive calls lagging it
    buyZoneMean: number | null;
    allMean: number | null;
    withinIC: number | null; // mean Spearman within each market-year (sector rotation inside a country)
    withinICPositive: string;
    timingSpread: number | null; // per index: return after cheap calls − after expensive calls, averaged
    timingPositive: string; // indexes where cheap calls beat expensive calls
  }>;
  byMarket: { market: string; calls: number; rankIC5: number | null; spread5: number | null }[];
  conclusions: string[]; // plain-English reading of the evidence
  caveats: string[];
}

const group = (v: VerdictKey) => (v === "deep-value" || v === "undervalued" ? "cheap" : v === "fair" ? "fair" : v === "unknown" ? null : "expensive");

function spearman(x: number[], y: number[]): number | null {
  const n = x.length;
  if (n < 5) return null;
  const rank = (a: number[]) => {
    const idx = a.map((v, i) => [v, i] as [number, number]).sort((p, q) => p[0] - q[0]);
    const r = new Array(n);
    idx.forEach(([, i], k) => (r[i] = k));
    return r as number[];
  };
  const rx = rank(x), ry = rank(y);
  const d2 = rx.reduce((s, v, i) => s + (v - ry[i]) ** 2, 0);
  return 1 - (6 * d2) / (n * (n * n - 1));
}

export async function runBacktest(store: SectorStore, env: Env): Promise<{ result: BacktestResult; calls: BacktestCall[] }> {
  const thisYear = new Date().getUTCFullYear();
  const lastComplete = thisYear - 1;
  const firstTest = 2012;
  const calls: BacktestCall[] = [];
  const yieldCache = new Map<string, Yields>();

  for (const code of [...TOPDOWN_MARKETS, "USX"]) {
    const ms = marketSeries(store, code);
    if (!ms) continue;
    const mkt = MARKETS[code];
    let ys = yieldCache.get(mkt.yieldSeries);
    if (!ys) {
      ys = mkt.yieldSeries ? await bondYields(env, mkt.yieldSeries, mkt.yieldFallback) : { now: mkt.yieldFallback, byYear: {}, live: false };
      yieldCache.set(mkt.yieldSeries, ys);
    }
    for (const it of ms.items) {
      for (let Y = Math.max(firstTest, it.firstYear + 6); Y <= lastComplete - 3; Y++) {
        const now = it.yearEndOf(Y);
        if (!now?.[1]) continue;
        // As-of inputs: history strictly before Y, Y's year-end as "today", and Y's bond yield.
        const years = Array.from({ length: Y - it.firstYear }, (_, i) => it.firstYear + i);
        const byYear = Object.fromEntries(Object.entries(ys.byYear).filter(([yy]) => Number(yy) <= Y));
        const yields: Yields = { now: ys.byYear[Y] ?? mkt.yieldFallback, byYear, live: ys.byYear[Y] != null };
        const a = analyzeTopDown(it.def, mkt, years, it.yearEndOf, { date: `${Y}-12-31`, row: now }, yields, new Map(), []);
        if (!a || a.priceToValue == null || !a.current || a.stats.peYears < 6) continue;
        const fwd = (k: number) => {
          const f = it.yearEndOf(Y + k)?.[0];
          return f && Y + k <= lastComplete ? (f / now[0]) ** (1 / k) - 1 : null;
        };
        calls.push({
          market: code === "USX" ? "US" : code, id: it.def.id, name: it.def.name, kind: it.def.kind, year: Y,
          pv: a.priceToValue, verdictKey: a.verdictKey, buyZone: a.buyZone, pe: a.current.pe,
          peVsMedian: a.stats.medianPE ? a.current.pe / a.stats.medianPE : null,
          r3: fwd(3), r5: fwd(5),
        });
      }
    }
  }

  const horizon = (h: "r3" | "r5") => {
    const withR = calls.filter((c) => c[h] != null);
    const bucket = (label: string, xs: BacktestCall[]): Bucket => {
      const r = xs.map((c) => c[h]!);
      return { label, n: r.length, mean: round(mean(r), 4), median: round(median(r), 4), positive: r.length ? round(r.filter((v) => v > 0).length / r.length, 2) : null };
    };
    const buckets = [
      bucket("Deep value", withR.filter((c) => c.verdictKey === "deep-value")),
      bucket("Undervalued", withR.filter((c) => c.verdictKey === "undervalued")),
      bucket("Fairly valued", withR.filter((c) => c.verdictKey === "fair")),
      bucket("Overvalued", withR.filter((c) => c.verdictKey === "overvalued")),
      bucket("Significantly overvalued", withR.filter((c) => c.verdictKey === "very-overvalued")),
    ];
    const cheap = withR.filter((c) => group(c.verdictKey) === "cheap").map((c) => c[h]!);
    const dear = withR.filter((c) => group(c.verdictKey) === "expensive").map((c) => c[h]!);
    // Cross-sectional skill, year by year (calls in the same year face the same macro backdrop).
    const ics: number[] = [], naive: number[] = [];
    let hitC = 0, nC = 0, hitE = 0, nE = 0;
    for (const y of [...new Set(withR.map((c) => c.year))]) {
      const cs = withR.filter((c) => c.year === y);
      const ic = spearman(cs.map((c) => -c.pv), cs.map((c) => c[h]!));
      if (ic != null) ics.push(ic);
      const nv = cs.filter((c) => c.peVsMedian != null);
      const nic = spearman(nv.map((c) => -c.peVsMedian!), nv.map((c) => c[h]!));
      if (nic != null) naive.push(nic);
      const med = median(cs.map((c) => c[h]!))!;
      for (const c of cs) {
        const g = group(c.verdictKey);
        if (g === "cheap") { nC++; if (c[h]! > med) hitC++; }
        if (g === "expensive") { nE++; if (c[h]! < med) hitE++; }
      }
    }
    const bz = withR.filter((c) => c.buyZone).map((c) => c[h]!);
    // Within-market ranking: compare indexes in the same country and year only.
    const within: number[] = [];
    for (const key of [...new Set(withR.map((c) => `${c.market}:${c.year}`))]) {
      const cs = withR.filter((c) => `${c.market}:${c.year}` === key);
      if (cs.length < 4) continue;
      const ic = spearman(cs.map((c) => -c.pv), cs.map((c) => c[h]!));
      if (ic != null) within.push(ic);
    }
    // Timing: for each index, did it do better after "cheap" calls than after "expensive" ones?
    const timing: number[] = [];
    for (const key of [...new Set(withR.map((c) => `${c.market}:${c.id}`))]) {
      const cs = withR.filter((c) => `${c.market}:${c.id}` === key);
      const ch = cs.filter((c) => group(c.verdictKey) === "cheap").map((c) => c[h]!);
      const ex = cs.filter((c) => group(c.verdictKey) === "expensive").map((c) => c[h]!);
      if (ch.length && ex.length) timing.push(mean(ch)! - mean(ex)!);
    }
    return {
      buckets,
      spreadCheapVsExpensive: cheap.length && dear.length ? round(mean(cheap)! - mean(dear)!, 4) : null,
      rankIC: round(mean(ics), 3),
      rankICPositiveYears: `${ics.filter((x) => x > 0).length} of ${ics.length}`,
      naiveIC: round(mean(naive), 3),
      hitRateCheap: nC ? round(hitC / nC, 2) : null,
      hitRateExpensive: nE ? round(hitE / nE, 2) : null,
      buyZoneMean: round(mean(bz), 4),
      allMean: round(mean(withR.map((c) => c[h]!)), 4),
      withinIC: round(mean(within), 3),
      withinICPositive: `${within.filter((x) => x > 0).length} of ${within.length}`,
      timingSpread: round(mean(timing), 4),
      timingPositive: `${timing.filter((x) => x > 0).length} of ${timing.length}`,
    };
  };

  const byMarket = [...new Set(calls.map((c) => c.market))].map((m) => {
    const cs = calls.filter((c) => c.market === m && c.r5 != null);
    const ics: number[] = [];
    for (const y of [...new Set(cs.map((c) => c.year))]) {
      const ys = cs.filter((c) => c.year === y);
      const ic = spearman(ys.map((c) => -c.pv), ys.map((c) => c.r5!));
      if (ic != null) ics.push(ic);
    }
    const cheap = cs.filter((c) => group(c.verdictKey) === "cheap").map((c) => c.r5!);
    const dear = cs.filter((c) => group(c.verdictKey) === "expensive").map((c) => c.r5!);
    return { market: m, calls: calls.filter((c) => c.market === m).length, rankIC5: round(mean(ics), 3), spread5: cheap.length && dear.length ? round(mean(cheap)! - mean(dear)!, 4) : null };
  });

  const years = calls.map((c) => c.year);
  const H = { r3: horizon("r3"), r5: horizon("r5") };
  const pctS = (x: number | null) => (x == null ? "n/a" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);
  const share = (s: string) => { const [a, b] = s.split(" of ").map(Number); return b ? a / b : 0; };
  const conclusions: string[] = [];
  const t3 = H.r3;
  conclusions.push(
    (t3.timingSpread ?? 0) > 0.02 && share(t3.timingPositive) >= 0.6
      ? `Timing within an index has helped: after a "cheap" call the same index returned ${pctS(t3.timingSpread)}/yr more over the next 3 years than after an "expensive" call (${t3.timingPositive} indexes). Over 5 years the edge shrinks to ${pctS(H.r5.timingSpread)}/yr.`
      : `Timing within an index has not reliably helped (3-yr edge ${pctS(t3.timingSpread)}/yr; ${t3.timingPositive} indexes positive).`,
  );
  conclusions.push(
    (t3.withinIC ?? 0) > 0.15
      ? `Ranking sectors within a country has worked (rank correlation ${t3.withinIC} at 3 years).`
      : `Ranking sectors within a country has been weak — close to chance (rank correlation ${t3.withinIC} at 3 years, positive in ${t3.withinICPositive} market-years).`,
  );
  conclusions.push(
    (H.r5.rankIC ?? 0) < 0
      ? `Ranking across countries failed in ${Math.min(...years)}–${Math.max(...years)}: "expensive" markets (led by US and Taiwan tech) kept beating "cheap" ones (China, Hong Kong) — the long drought for value investing. Cheap calls trailed expensive ones by ${(Math.abs(H.r5.spreadCheapVsExpensive ?? 0) * 100).toFixed(1)}%/yr over 5 years.`
      : `Ranking across countries has worked (rank correlation ${H.r5.rankIC} at 5 years).`,
  );
  conclusions.push("Bottom line: use the verdicts as long-term risk context and to pace purchases into an index you already want to own — not as a short-term forecast or a cross-country league table.");

  const result: BacktestResult = {
    generatedAt: new Date().toISOString(),
    years: [Math.min(...years), Math.max(...years)],
    calls: calls.length,
    indexes: new Set(calls.map((c) => `${c.market}:${c.id}`)).size,
    markets: [...new Set(calls.map((c) => c.market))],
    horizons: H,
    byMarket,
    conclusions,
    caveats: [
      "Pooling all countries into one ranking mixes currencies and country-wide booms (e.g. US & Taiwan tech vs Hong Kong & China in 2012–2022), so the within-market and timing tests are the fairer read of the method.",
      "Each call uses only data available at that year-end (no look-ahead), but the methodology itself was designed in 2026 — some hindsight in its design is unavoidable.",
      "Forward returns are price returns (dividends excluded) in each index's own currency; MSCI country and US results use ETF prices in USD.",
      "Calls from consecutive years overlap in time, so the sample is smaller than the call count suggests; treat results as indicative, not statistically definitive.",
      "US results use a top-down proxy (World PE Ratio's P/E history); the live US valuations are bottom-up from SEC filings and can't be replayed historically.",
      "Bond-yield history starts in 2000 and China has no free yield series (2% estimate), which weakens the rate-based method in early years.",
    ],
  };
  return { result, calls };
}

// Cached daily in the engine store; returns per-index track records too.
export async function getBacktest(store: SectorStore, env: Env): Promise<{ result: BacktestResult; calls: BacktestCall[] } | null> {
  const meta = getJson<{ refreshedAt: number }>(store, "meta");
  const cached = getJson<{ key: string; result: BacktestResult; calls: BacktestCall[] }>(store, "backtest:v4");
  const key = `${meta?.refreshedAt ?? 0}:${new Date().toISOString().slice(0, 10)}`;
  if (cached && cached.key === key) return cached;
  const { result, calls } = await runBacktest(store, env);
  if (!result.calls) return null;
  const out = { key, result, calls };
  store.set("backtest:v4", JSON.stringify(out));
  return out;
}


// Price ÷ fair value at each past year-end for one index (no look-ahead) — used
// to replay valuation-aware portfolios (e.g. "Buffett today").
export async function pvHistory(store: SectorStore, env: Env, code: string, id: string): Promise<Record<number, number>> {
  const ms = marketSeries(store, code);
  const it = ms?.items.find((i) => i.def.id === id);
  if (!ms || !it) return {};
  const mkt = MARKETS[code];
  const ys = mkt.yieldSeries ? await bondYields(env, mkt.yieldSeries, mkt.yieldFallback) : { now: mkt.yieldFallback, byYear: {}, live: false };
  const out: Record<number, number> = {};
  for (let Y = it.firstYear + 6; Y <= new Date().getUTCFullYear() - 1; Y++) {
    const now = it.yearEndOf(Y);
    if (!now?.[1]) continue;
    const years = Array.from({ length: Y - it.firstYear }, (_, i) => it.firstYear + i);
    const byYear = Object.fromEntries(Object.entries(ys.byYear).filter(([yy]) => Number(yy) <= Y));
    const yields: Yields = { now: ys.byYear[Y] ?? mkt.yieldFallback, byYear, live: ys.byYear[Y] != null };
    const a = analyzeTopDown(it.def, mkt, years, it.yearEndOf, { date: `${Y}-12-31`, row: now }, yields, new Map(), []);
    if (a?.priceToValue != null) out[Y] = a.priceToValue;
  }
  return out;
}
