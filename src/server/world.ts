// World index valuation: country catalogue + top-down valuation of markets
// whose index providers publish an official P/E history — India (NSE), China
// (CSI), Japan (Nikkei) and South Korea (KRX). Uses the same Buffett pipeline
// as the US sector engine (10-yr P/E history, normalized earnings, fair-value
// methods, price-to-value verdict), expressed in index points:
// "Nifty 50 fair value ≈ 26,800 vs 25,280 today".

import {
  ERP, INDEXES, bondYields, clamp, getJson, mean, median, pct, rankText, robustTrend, round,
  type EtfInfo, type FairMethod, type HistoryRow, type PriceHist, type QualityCheck, type Quote, type SectorAnalysis, type SectorStore, type VerdictKey, type Yields,
} from "./sectors";
import { INDIA_INDEXES, NSE_SWITCH, nseLookup, type NseDay } from "./nse";
import { CHINA_INDEXES, JAPAN_INDEXES, KOREA_INDEXES, type History, type Row, type Snapshot, type TopDownDef } from "./asia";
import { EXPERT_REFS, wpeLatest, wpeRecentRejects, wpeYearEnd, type WorldPe } from "./experts";
import { DISCLAIMER } from "./types";
import type { Env } from "./types";

export interface CountryDef {
  code: string;
  name: string;
  flag: string;
  currency: string;
  headline: string; // id of the benchmark index
  status: "live" | "soon";
  source: string;
  tables?: { broad: string; sector: string }; // table titles in the country view
}

export const COUNTRIES: CountryDef[] = [
  {
    code: "WD", name: "World", flag: "🌐", currency: "USD", headline: "WORLD", status: "live",
    source: "World PE Ratio monthly P/E for the FTSE All-World and regional indexes (via Vanguard/iShares ETFs), in USD; all-in-one ETFs valued through their holdings",
    tables: { broad: "World index", sector: "Regions & countries" },
  },
  { code: "US", name: "United States", flag: "🇺🇸", currency: "USD", headline: "SPY", status: "live", source: "SEC filings of every member, 12 yrs" },
  { code: "IN", name: "India", flag: "🇮🇳", currency: "INR", headline: "NIFTY50", status: "live", source: "NSE official index P/E, P/B & yield, since 2014" },
  { code: "CN", name: "China", flag: "🇨🇳", currency: "CNY", headline: "CSI300", status: "live", source: "China Securities Index Co. official index P/E, since 2014" },
  { code: "JP", name: "Japan", flag: "🇯🇵", currency: "JPY", headline: "N225", status: "live", source: "Nikkei Inc. official Nikkei 225 P/E, P/B & yield, since 2014" },
  { code: "KR", name: "South Korea", flag: "🇰🇷", currency: "KRW", headline: "KOSPI200", status: "live", source: "Korea Exchange official index P/E, P/B & yield, since 2014" },
  { code: "HK", name: "Hong Kong", flag: "🇭🇰", currency: "USD", headline: "HKMSCI", status: "live", source: "World PE Ratio monthly P/E for MSCI Hong Kong (via EWH), in USD, since 1995" },
  { code: "TW", name: "Taiwan", flag: "🇹🇼", currency: "USD", headline: "TWMSCI", status: "live", source: "World PE Ratio monthly P/E for MSCI Taiwan (via EWT), in USD, since 2000" },
  { code: "CA", name: "Canada", flag: "🇨🇦", currency: "USD", headline: "CAMSCI", status: "live", source: "World PE Ratio monthly P/E for MSCI Canada (via EWC), in USD, since 1995" },
  { code: "AU", name: "Australia", flag: "🇦🇺", currency: "USD", headline: "AUMSCI", status: "live", source: "World PE Ratio monthly P/E for MSCI Australia (via EWA), in USD, since 1995" },
];

const DAY = 86_400_000;
const verdictOf = (pv: number | null): { key: VerdictKey; label: string } => {
  const key: VerdictKey = pv == null ? "unknown" : pv < 0.7 ? "deep-value" : pv < 0.9 ? "undervalued" : pv <= 1.1 ? "fair" : pv <= 1.3 ? "overvalued" : "very-overvalued";
  return { key, label: { "deep-value": "Deep value", undervalued: "Undervalued", fair: "Fairly valued", overvalued: "Overvalued", "very-overvalued": "Significantly overvalued", unknown: "Not enough data" }[key] };
};

// Per-market presentation + economics for the top-down engine.
export interface MarketCtx {
  code: string;
  currency: string;
  sym: string;
  sub?: string; // "paise" → "94 paise per ₹1"
  locale: string;
  bond: string;
  yieldSeries: string; // FRED 10-yr government bond series ("" = unavailable)
  yieldFallback: number;
  growthPass: number; // trend earnings growth that counts as "growing" (≈ local nominal GDP growth)
  growthNote: string;
  source: string;
}
export const MARKETS: Record<string, MarketCtx> = {
  IN: { code: "IN", currency: "INR", sym: "₹", sub: "paise", locale: "en-IN", bond: "India's 10-yr G-Sec", yieldSeries: "INDIRLTLT01STM", yieldFallback: 0.07, growthPass: 0.09, growthNote: "India's nominal economy grows ~10%/yr", source: "NSE's official index P/E, P/B and dividend yield (trailing, free-float)" },
  CN: { code: "CN", currency: "CNY", sym: "¥", locale: "en-US", bond: "China's 10-yr government bond", yieldSeries: "", yieldFallback: 0.02, growthPass: 0.06, growthNote: "China's nominal economy grows ~5%/yr", source: "China Securities Index Co.'s official index P/E" },
  JP: { code: "JP", currency: "JPY", sym: "¥", locale: "en-US", bond: "Japan's 10-yr JGB", yieldSeries: "IRLTLT01JPM156N", yieldFallback: 0.015, growthPass: 0.04, growthNote: "Japan's nominal economy grows ~2–3%/yr", source: "Nikkei Inc.'s official Nikkei 225 P/E, P/B and dividend yield (index-weight basis, matching the index level)" },
  KR: { code: "KR", currency: "KRW", sym: "₩", locale: "en-US", bond: "Korea's 10-yr KTB", yieldSeries: "IRLTLT01KRM156N", yieldFallback: 0.03, growthPass: 0.05, growthNote: "Korea's nominal economy grows ~4–5%/yr", source: "Korea Exchange's official index P/E, P/B and dividend yield (weighted)" },
};

const msci = (code: string, country: string, etf: string, bond: string, yieldSeries: string, yieldFallback: number): MarketCtx => ({
  code, currency: "USD", sym: "$", sub: "¢", locale: "en-US", bond, yieldSeries, yieldFallback, growthPass: 0.05,
  growthNote: "earnings measured in USD, so currency moves are included",
  source: `World PE Ratio's monthly trailing P/E for MSCI ${country} (via iShares ${etf}), priced in USD`,
});
MARKETS.HK = msci("HK", "Hong Kong", "EWH", "US 10-yr Treasury (the HKD is pegged to the USD)", "DGS10", 0.045);
MARKETS.TW = msci("TW", "Taiwan", "EWT", "Taiwan's 10-yr government bond", "", 0.017);
MARKETS.CA = msci("CA", "Canada", "EWC", "Canada's 10-yr government bond", "IRLTLT01CAM156N", 0.035);
MARKETS.AU = msci("AU", "Australia", "EWA", "Australia's 10-yr government bond", "IRLTLT01AUM156N", 0.045);
MARKETS.WD = {
  ...msci("WD", "", "", "US 10-yr Treasury (USD investor)", "DGS10", 0.045),
  growthPass: 0.05, growthNote: "world nominal GDP grows ~5%/yr; earnings measured in USD",
  source: "World PE Ratio's monthly trailing P/E for each index (via the ETF named), priced in USD",
};
// US re-valued top-down from World PE Ratio's P/E history — used only by the
// backtest (the live US view is bottom-up from SEC filings).
MARKETS.USX = {
  code: "US", currency: "USD", sym: "$", sub: "¢", locale: "en-US", bond: "US 10-yr Treasury", yieldSeries: "DGS10", yieldFallback: 0.045,
  growthPass: 0.06, growthNote: "US nominal economy grows ~4–5%/yr", source: "World PE Ratio's monthly trailing P/E (backtest proxy)",
};

type IndexMeta = Pick<TopDownDef, "id" | "name" | "kind" | "financial" | "etf" | "alts" | "blurb">;

export const MSCI_INDEXES: (IndexMeta & { country: string; wpe: string; priceEtf: string })[] = [
  { id: "HKMSCI", name: "MSCI Hong Kong", kind: "broad", country: "HK", wpe: "area/hong-kong", priceEtf: "EWH", etf: { symbol: "EWH", ter: null }, blurb: "Hong Kong-listed large & mid caps (AIA, HKEX, Tencent-era financials and property)." },
  { id: "TWMSCI", name: "MSCI Taiwan", kind: "broad", country: "TW", wpe: "area/taiwan", priceEtf: "EWT", etf: { symbol: "EWT", ter: null }, alts: ["FLTW"], blurb: "Taiwan large & mid caps — dominated by TSMC and electronics." },
  { id: "CAMSCI", name: "MSCI Canada", kind: "broad", country: "CA", wpe: "area/canada", priceEtf: "EWC", etf: { symbol: "EWC", ter: null }, alts: ["FLCA"], blurb: "Canadian large & mid caps — banks, energy, rails and miners (≈ S&P/TSX 60)." },
  { id: "AUMSCI", name: "MSCI Australia", kind: "broad", country: "AU", wpe: "area/australia", priceEtf: "EWA", etf: { symbol: "EWA", ter: null }, alts: ["FLAU"], blurb: "Australian large & mid caps — banks and miners (≈ S&P/ASX 50)." },
  // World (USD): the global index, regions, and major European markets.
  { id: "WORLD", name: "FTSE All-World", kind: "broad", country: "WD", wpe: "area/all-world", priceEtf: "VT", etf: { symbol: "VT", ter: null }, alts: ["ACWI"], blurb: "~9,500 large & mid caps in 49 countries (≈60% US) — the whole world stock market in one fund." },
  { id: "EUROPE", name: "FTSE Developed Europe", kind: "sector", country: "WD", wpe: "area/europe", priceEtf: "VGK", etf: { symbol: "VGK", ter: null }, alts: ["IEUR"], blurb: "~1,300 European companies (UK, France, Switzerland, Germany, Netherlands…)." },
  { id: "PACIFIC", name: "FTSE Developed Asia Pacific", kind: "sector", country: "WD", wpe: "area/pacific", priceEtf: "VPL", etf: { symbol: "VPL", ter: null }, blurb: "Japan, Australia, South Korea, Hong Kong, Singapore, New Zealand." },
  { id: "EMERGING", name: "Emerging Markets", kind: "sector", country: "WD", wpe: "area/emerging-markets", priceEtf: "EEM", etf: { symbol: "VWO", ter: null }, alts: ["IEMG", "EEM"], blurb: "China, India, Taiwan, Brazil, Saudi Arabia, South Africa… (valuation via MSCI EM / EEM)." },
  { id: "LATAM", name: "Latin America", kind: "sector", country: "WD", wpe: "area/latin-america", priceEtf: "FLLA", etf: { symbol: "FLLA", ter: null }, alts: ["ILF"], blurb: "Brazil, Mexico, Chile, Peru — commodity- and bank-heavy." },
  { id: "UK", name: "United Kingdom", kind: "sector", country: "WD", wpe: "area/united-kingdom", priceEtf: "EWU", etf: { symbol: "FLGB", ter: null }, alts: ["EWU"], blurb: "FTSE 100-style blue chips: energy, banks, pharma, consumer staples." },
  { id: "GERMANY", name: "Germany", kind: "sector", country: "WD", wpe: "area/germany", priceEtf: "EWG", etf: { symbol: "EWG", ter: null }, blurb: "DAX-style industrials, autos, SAP, Siemens, Allianz." },
  { id: "FRANCE", name: "France", kind: "sector", country: "WD", wpe: "area/france", priceEtf: "EWQ", etf: { symbol: "EWQ", ter: null }, blurb: "CAC 40-style luxury (LVMH, Hermès), energy, aerospace, banks." },
  { id: "SWITZERLAND", name: "Switzerland", kind: "sector", country: "WD", wpe: "area/switzerland", priceEtf: "EWL", etf: { symbol: "EWL", ter: null }, blurb: "Defensive giants: Nestlé, Roche, Novartis, UBS." },
];

// ---------------------------------------------------------------- data readiness
export function indiaDataReady(store: SectorStore): boolean {
  return !!store.get("nse:latest") && !!store.get("nse:switch") && !!store.get(`nse:${new Date().getUTCFullYear() - 1}`);
}
export function asiaDataReady(store: SectorStore): boolean {
  return !!store.get(`csi:${CHINA_INDEXES[0].code}`) && !!store.get("nk:latest") && !!store.get(`krx:${KOREA_INDEXES[1].code}:latest`)
    && !!store.get(`wpe:${MSCI_INDEXES[0].wpe}`) && !!store.get(`etfp:${MSCI_INDEXES[0].priceEtf}`)
    && !!store.get("wpe:area/all-world") && !!store.get("etfp:VT") && !!store.get("fund:XEQT.TO");
}

// One index's valuation inputs: year-end [level, P/E, P/B, yield] by year, and
// the latest snapshot. The live engine and the backtest both read these.
export interface SeriesItem { def: IndexMeta; yearEndOf: (y: number) => Row | null; latest: Snapshot | null; firstYear: number; note: string[] }
export interface MarketSeries { code: string; mkt: MarketCtx; dataKey: string; items: SeriesItem[] }

export function marketSeries(store: SectorStore, code: string, quotes?: Map<string, Quote>): MarketSeries | null {
  const thisYear = new Date().getUTCFullYear();
  if (code === "IN") {
    const latest = getJson<NseDay>(store, "nse:latest");
    if (!latest) return null;
    const sw = getJson<{ pre: NseDay; post: NseDay }>(store, "nse:switch");
    const days = new Map(Array.from({ length: thisYear - 2012 }, (_, i) => 2012 + i).map((y) => [y, getJson<NseDay>(store, `nse:${y}`)]));
    const items = INDIA_INDEXES.map((def): SeriesItem | null => {
      const cur = nseLookup(latest, def);
      if (!cur) return null;
      // Splice factor: consolidated ÷ standalone earnings at NSE's 31-Mar-2021 changeover.
      const pre = sw ? nseLookup(sw.pre, def) : null, post = sw ? nseLookup(sw.post, def) : null;
      let splice = 1;
      if (pre?.[1] && post?.[1]) {
        const f = post[0] / post[1] / (pre[0] / pre[1]);
        if (f > 0.7 && f < 1.6) splice = f;
      }
      const yearEndOf = (y: number): Row | null => {
        const r = nseLookup(days.get(y) ?? null, def);
        const adj = y <= NSE_SWITCH.lastYearBefore ? splice : 1; // restate pre-2021 years on the consolidated basis
        return r ? [r[0], r[1] != null ? r[1] / adj : null, r[2], r[3]] : null;
      };
      const note = `NSE switched from standalone to consolidated earnings on 31 Mar 2021${splice !== 1 ? `; earlier years are restated onto the consolidated basis using NSE's own changeover (earnings ×${splice.toFixed(2)} for this index)` : ""}.`;
      return { def, yearEndOf, latest: { date: latest.date, row: cur }, firstYear: 2012, note: [note] };
    }).filter((x): x is SeriesItem => !!x);
    return { code, mkt: MARKETS.IN, dataKey: `${latest.date}:${sw ? 1 : 0}`, items };
  }
  if (code === "CN") {
    const head = getJson<History>(store, `csi:${CHINA_INDEXES[0].code}`);
    if (!head?.latest) return null;
    const items = CHINA_INDEXES.map((def): SeriesItem | null => {
      const h = getJson<History>(store, `csi:${def.code}`);
      return h?.latest ? {
        def, yearEndOf: (y) => h.yearEnd[y] ?? null, latest: h.latest, firstYear: 2008,
        note: [
          "China's 10-yr government bond yield isn't available from FRED, so a 2% estimate is used for discounting and the rate-adjusted method is skipped.",
          "CSI's free data has no price-to-book, so return-on-equity checks are unavailable for China.",
        ],
      } : null;
    }).filter((x): x is SeriesItem => !!x);
    return { code, mkt: MARKETS.CN, dataKey: `${head.latest.date}:${items.length}`, items };
  }
  if (code === "JP") {
    const latest = getJson<Snapshot>(store, "nk:latest");
    if (!latest) return null;
    return {
      code, mkt: MARKETS.JP, dataKey: latest.date,
      items: JAPAN_INDEXES.map((def) => ({
        def, yearEndOf: (y: number) => getJson<Row>(store, `nk:${y}`), latest, firstYear: 2008,
        note: ["Japan's sector P/E histories aren't published for free, so only the Nikkei 225 is valued. The US-listed EWJ / FLJP funds track broader Japan indexes."],
      })),
    };
  }
  if (code === "KR") {
    const head = getJson<Snapshot>(store, `krx:${KOREA_INDEXES[1].code}:latest`);
    if (!head) return null;
    const items = KOREA_INDEXES.map((def): SeriesItem | null => {
      const latest = getJson<Snapshot>(store, `krx:${def.code}:latest`);
      return latest ? { def, yearEndOf: (y) => getJson<Row>(store, `krx:${def.code}:${y}`), latest, firstYear: 2008, note: [] } : null;
    }).filter((x): x is SeriesItem => !!x);
    return { code, mkt: MARKETS.KR, dataKey: `${head.date}:${items.length}`, items };
  }
  if (code === "HK" || code === "TW" || code === "CA" || code === "AU" || code === "WD") {
    const items = MSCI_INDEXES.filter((d) => d.country === code).map((def): SeriesItem | null => {
      const w = getJson<WorldPe>(store, `wpe:${def.wpe}`);
      const px = getJson<PriceHist>(store, `etfp:${def.priceEtf}`);
      if (!w || !px) return null;
      const last = wpeLatest(w);
      const rejects = wpeRecentRejects(w);
      const live = quotes?.get(def.priceEtf)?.price ?? null;
      const latest = last && live ? { date: new Date().toISOString().slice(0, 10), row: [live, last.pe, null, null] as Row } : null;
      return {
        def, firstYear: Math.max(2000, Math.floor(w.series[0][0] / 12)),
        yearEndOf: (y) => (px.ye[y] != null && wpeYearEnd(w, y) != null ? [px.ye[y], wpeYearEnd(w, y), null, null] : null),
        latest,
        note: [
          `P/E history is World PE Ratio's (an independent analytics site) for the index behind ${def.priceEtf}; index earnings are derived as ETF price ÷ P/E, in USD.`,
          ...rejects.map((r) => `The provider's ${r.month} P/E reading (${r.pe.toFixed(1)}) was rejected as a data glitch (a >25% one-month jump); the last reliable reading is used, with earnings assumed unchanged since then.`),
          ...(code === "WD" ? [] : ["No free sector P/E history exists for this market, so only the national index is valued."]),
        ],
      };
    }).filter((x): x is SeriesItem => !!x);
    return items.length ? { code, mkt: MARKETS[code], dataKey: items.map((i) => i.latest?.date ?? "").join(","), items } : null;
  }
  if (code === "USX") {
    const items = INDEXES.map((d): SeriesItem | null => {
      const ref = EXPERT_REFS[d.id];
      const w = ref ? getJson<WorldPe>(store, `wpe:${ref.wpe}`) : null;
      const px = getJson<PriceHist>(store, `etfp:${d.id}`);
      if (!w || !px) return null;
      return {
        def: { id: d.id, name: d.name, kind: d.kind, financial: d.owner === "earnings", blurb: d.blurb },
        firstYear: Math.max(2000, Math.floor(w.series[0][0] / 12)),
        yearEndOf: (y) => (px.ye[y] != null && wpeYearEnd(w, y) != null ? [px.ye[y], wpeYearEnd(w, y), null, null] : null),
        latest: null, note: [],
      };
    }).filter((x): x is SeriesItem => !!x);
    return items.length ? { code: "USX", mkt: MARKETS.USX, dataKey: "", items } : null;
  }
  return null;
}

// ---------------------------------------------------------------- live valuation per market
// Changes whenever a data refresh completes, so cached results never outlive their inputs.
const refreshedAt = (store: SectorStore) => getJson<{ refreshedAt: number }>(store, "meta")?.refreshedAt ?? 0;
const caches = new Map<string, { key: string; at: number; byId: Map<string, SectorAnalysis> }>();

export async function analyzeMarket(store: SectorStore, env: Env, code: string, quotes: Map<string, Quote>): Promise<Map<string, SectorAnalysis> | null> {
  const ms = marketSeries(store, code, quotes);
  if (!ms) return null;
  const mkt = ms.mkt;
  const yields: Yields = mkt.yieldSeries ? await bondYields(env, mkt.yieldSeries, mkt.yieldFallback) : { now: mkt.yieldFallback, byYear: {}, live: false };
  // Recompute whenever an input changes (new trading day, data, live yields, quotes).
  const key = [ms.dataKey, ms.items.length, refreshedAt(store), yields.live ? 1 : 0, quotes.size ? 1 : 0].join(":");
  const hit = caches.get(code);
  if (hit && hit.key === key && Date.now() - hit.at < 15 * 60_000) return hit.byId;
  const lastYear = new Date().getUTCFullYear() - 1;
  const byId = new Map<string, SectorAnalysis>();
  for (const it of ms.items) {
    if (!it.latest) continue;
    const years = Array.from({ length: lastYear - it.firstYear + 1 }, (_, i) => it.firstYear + i);
    const a = analyzeTopDown(it.def, mkt, years, it.yearEndOf, it.latest, yields, quotes, it.note);
    if (a) byId.set(a.id, a);
  }
  if (!byId.size) return null;
  caches.set(code, { key, at: Date.now(), byId });
  return byId;
}

export const TOPDOWN_MARKETS = ["WD", "IN", "CN", "JP", "KR", "HK", "TW", "CA", "AU"];

// ---------------------------------------------------------------- generic top-down engine
export function analyzeTopDown(
  def: IndexMeta,
  mkt: MarketCtx,
  years: number[],
  yearEndOf: (y: number) => Row | null,
  latest: Snapshot,
  yields: Yields,
  quotes: Map<string, Quote>,
  notes: string[],
): SectorAnalysis | null {
  const cur = latest.row;
  const [level, peNow] = cur;
  const fmtLevel = (x: number) => Math.round(x).toLocaleString(mkt.locale);

  // ---- history from year-end snapshots (index EPS = level ÷ P/E)
  const history: HistoryRow[] = [];
  const roeBy: (number | null)[] = [];
  let prevEps: number | null = null, base: number | null = null;
  for (const y of years) {
    const r = yearEndOf(y);
    const pe = r?.[1] ?? null, pb = r?.[2] ?? null;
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
  const peHist = history.slice(-10).map((h) => h.pe).filter((x): x is number => x != null && x < 150);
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
    let rule = "Current earnings used as-is (not enough history for a reliable trend).";
    if (fit && trendNow && vsTrend) {
      const w = clamp(fit.r2, 0.25, 0.75);
      normalized = w * epsNow + (1 - w) * trendNow;
      const pos = Math.abs(vsTrend - 1) < 0.05 ? "in line with" : `${pct(Math.abs(vsTrend - 1), 0)} ${vsTrend > 1 ? "above" : "below"}`;
      rule = `Index earnings (${epsNow.toFixed(epsNow < 100 ? 1 : 0)} pts per unit) are ${pos} their 10-yr trend. Fair earnings = ${pct(w, 0)} current + ${pct(1 - w, 0)} trend, weighted by how steady this index's earnings have been (trend fit R² ${fit.r2.toFixed(2)}).`;
    }
    fairEarnings = { ttm: epsNow, trend: trendNow, normalized, vsTrend: round(vsTrend, 3), rule };
  }

  // ---- fair value (index points)
  const methods: FairMethod[] = [];
  const r = yields.now + ERP;
  const gT = clamp(yields.now - 0.015, 0.02, 0.06); // long-run nominal growth tied to local rates
  const rr = Math.max(r, gT + 0.02);
  if (fairEarnings && fairEarnings.normalized > 0) {
    const En = fairEarnings.normalized;
    if (medianPE) methods.push({ key: "multiple", label: "Historical multiple", value: En * medianPE, impliedPE: medianPE, detail: `Fair earnings × 10-yr median P/E of ${medianPE.toFixed(1)}.` });
    const ownerRatio = def.financial ? 1 : 0.85;
    const gHist = [trendGrowth, cagr10].filter((x): x is number => x != null);
    const g0 = clamp(gHist.length ? Math.min(...gHist) : gT, 0, 0.12);
    let oe = En * ownerRatio, pv = 0;
    for (let t = 1; t <= 10; t++) {
      oe *= 1 + (g0 + ((gT - g0) * (t - 1)) / 9);
      pv += oe / (1 + rr) ** t;
    }
    pv += (oe * (1 + gT)) / (rr - gT) / (1 + rr) ** 10;
    methods.push({
      key: "dcf", label: "Owner-earnings DCF", value: pv, impliedPE: pv / En,
      detail: `${def.financial ? "Owner earnings = fair earnings (financials)" : "Owner earnings = 85% of fair earnings (conservative; index data has no cash-flow figures)"}; growth ${pct(g0)} fading to ${pct(gT)} over 10 yrs; discounted at ${pct(rr)} (${mkt.bond} ${pct(yields.now, 2)}${yields.live ? "" : " est."} + ${pct(ERP)} equity premium).`,
    });
    const spreads = history.slice(-10).filter((h) => h.pe && h.y10 != null).map((h) => 1 / h.pe! - h.y10!);
    const medSpread = median(spreads);
    if (yields.live && medSpread != null && spreads.length >= 5) {
      const fairEY = Math.max(0.025, yields.now + medSpread);
      methods.push({
        key: "rates", label: "Rate-adjusted multiple", value: En / fairEY, impliedPE: 1 / fairEY,
        detail: `Historically this index's earnings yield ran ${medSpread >= 0 ? "+" : ""}${(medSpread * 100).toFixed(1)} pts vs ${mkt.bond} (median). Applied to today's ${pct(yields.now, 2)} → fair earnings yield ${pct(fairEY)} → fair P/E ${(1 / fairEY).toFixed(1)}.`,
      });
    }
    // Lenders: Buffett values them on returns vs book value, not P/E.
    // Justified P/B = (normalized ROE − g) / (r − g), using the 10-yr median ROE.
    if (def.financial && cur[2]) {
      const roeNorm = median(roeBy.slice(-10).filter((x): x is number => x != null));
      if (roeNorm != null && roeNorm > gT) {
        const fairPB = (roeNorm - gT) / (rr - gT);
        const bvps = level / cur[2];
        methods.push({
          key: "pb", label: "Justified price-to-book", value: bvps * fairPB, impliedPE: (bvps * fairPB) / En,
          detail: `For lenders, value comes from returns on book equity: 10-yr median ROE ${pct(roeNorm)} vs ${pct(rr)} required return and ${pct(gT)} long-run growth → fair P/B ${fairPB.toFixed(2)} (today ${cur[2].toFixed(2)}).`,
        });
      }
    }
  }
  const values = methods.map((m) => m.value);
  const fairValue = values.length && epsNow ? { low: Math.min(...values), mid: median(values)!, high: Math.max(...values), fairPE: round(median(values)! / epsNow, 1)! } : null;
  const priceToValue = fairValue ? level / fairValue.mid : null;
  const verdict = verdictOf(priceToValue);

  // ---- quality (index level: ROE = P/B ÷ P/E)
  const roeVals = roeBy.slice(-10).filter((x): x is number => x != null);
  const roeAvg = mean(roeVals);
  const roeNow = cur[1] && cur[2] ? cur[2] / cur[1] : null;
  const declines = history.slice(-10).filter((h) => h.growth != null && h.growth < 0).length;
  const checks: QualityCheck[] = [];
  const add = (label: string, status: QualityCheck["status"], detail: string) => checks.push({ label, status, detail });
  if (roeAvg != null) add("High returns on equity", roeAvg >= 0.15 ? "pass" : roeAvg >= 0.1 ? "partial" : "fail", `10-yr average ROE ${pct(roeAvg)} (today ${pct(roeNow)})`);
  if (roeAvg != null && roeNow != null) add("Stable returns", roeNow >= roeAvg * 0.85 ? "pass" : roeNow >= roeAvg * 0.65 ? "partial" : "fail", `Today's ROE is ${pct(roeNow / roeAvg, 0)} of its 10-yr average`);
  add("Consistent earnings", declines <= 2 ? "pass" : declines <= 4 ? "partial" : "fail", `${declines} down year${declines === 1 ? "" : "s"} in the last 10`);
  if (trendGrowth != null) add("Growing earnings", trendGrowth >= mkt.growthPass ? "pass" : trendGrowth >= mkt.growthPass / 2 ? "partial" : "fail", `Trend earnings growth ${pct(trendGrowth)}/yr (${mkt.growthNote})`);
  const score = checks.length ? checks.reduce((s, c) => s + (c.status === "pass" ? 1 : c.status === "partial" ? 0.5 : 0), 0) / checks.length : 0;
  const grade = score >= 0.8 ? "A" : score >= 0.6 ? "B" : score >= 0.4 ? "C" : "D";

  // ---- flags & reasons
  const flags: SectorAnalysis["flags"] = [];
  if (vsTrend != null && vsTrend > 1.25) flags.push({ level: "warn", text: `Earnings are ${pct(vsTrend - 1, 0)} above their 10-yr trend — profits may be near a cyclical peak, so a low P/E can be a value trap.` });
  if (vsTrend != null && vsTrend < 0.8) flags.push({ level: "info", text: `Earnings are ${pct(1 - vsTrend, 0)} below trend — possibly a cyclical trough; the valuation assumes a recovery toward trend.` });
  if (trendGrowth != null && trendGrowth < 0) flags.push({ level: "warn", text: "The 10-yr earnings trend is declining." });
  if (roeAvg != null && roeNow != null && roeNow < roeAvg * 0.75) flags.push({ level: "warn", text: `Returns on equity are deteriorating (${pct(roeNow)} today vs ${pct(roeAvg)} average).` });
  if (fairValue && fairValue.high / fairValue.low > 1.6) flags.push({ level: "info", text: "The valuation methods disagree widely — treat the fair value as a broad range." });
  if (peHist.length < 8) flags.push({ level: "info", text: `Only ${peHist.length} years of P/E history are available for this index.` });
  if (!yields.live && mkt.yieldSeries) flags.push({ level: "warn", text: `Live ${mkt.bond} yield unavailable — using a ${pct(mkt.yieldFallback)} default; the rate-adjusted method is skipped.` });
  flags.push({ level: "info", text: `Source: ${mkt.source}.` });
  for (const n of notes) flags.push({ level: "info", text: n });
  flags.push({ level: "info", text: `Values are in ${mkt.currency} — for a USD-based investor, currency moves add risk and return.` });

  const reasons: string[] = [];
  if (priceToValue != null && fairValue) {
    const pay = priceToValue < 1 && mkt.sub ? `${Math.round(priceToValue * 100)} ${mkt.sub}` : `${mkt.sym}${priceToValue.toFixed(2)}`;
    reasons.push(`You pay about ${pay} for each ${mkt.sym}1 of estimated value — a ${pct(Math.abs(1 - priceToValue), 0)} ${priceToValue < 1 ? "discount" : "premium"} (fair level ≈ ${fmtLevel(fairValue.mid)} vs ${fmtLevel(level)} today).`);
  }
  if (current && medianPE) reasons.push(`P/E is ${current.pe.toFixed(1)} vs a 10-yr median of ${medianPE.toFixed(1)}${pePercentile != null ? ` — ${rankText(pePercentile, peHist.length)}` : ""}.`);
  if (trendGrowth != null) reasons.push(`Index earnings have grown ~${pct(trendGrowth)}/yr${lastRow?.growth != null ? `; last calendar year ${lastRow.growth >= 0 ? "+" : ""}${pct(lastRow.growth)}` : ""}${ttmGrowth != null ? `, since then ${ttmGrowth >= 0 ? "+" : ""}${pct(ttmGrowth)}` : ""}.`);
  if (current && fairEarnings) {
    const ey = fairEarnings.normalized / level;
    reasons.push(`Fair earnings yield is ${pct(ey)} vs ${pct(yields.now, 2)} on ${mkt.bond}${yields.live ? "" : " (estimate)"} — ${ey > yields.now ? "stocks out-earn bonds" : "bonds out-yield this index's earnings"} (interest rates act like gravity on valuations).`);
  }
  reasons.push(`Quality grade ${grade}: ${checks.filter((c) => c.status === "pass").map((c) => c.label.toLowerCase()).join(", ") || "few quality checks passed"}.`);

  const confidence: SectorAnalysis["confidence"] =
    peHist.length < 6 || methods.length < 2 ? "low" : peHist.length >= 9 && methods.length >= 3 && (!fairValue || fairValue.high / fairValue.low <= 1.6) ? "high" : "medium";
  // Buy zone demands a margin of safety the methods broadly agree on (high ÷ low ≤ 2).
  const buyZone = priceToValue != null && priceToValue <= 0.9 && grade !== "D" && !flags.some((f) => f.level === "warn") && confidence !== "low" && (!fairValue || fairValue.high / fairValue.low <= 2);

  const info = (symbol: string, ter: number | null, recommended: boolean): EtfInfo => {
    const q = quotes.get(symbol);
    return {
      symbol, name: q?.name ?? symbol, price: q?.price ?? null, expenseRatio: ter ?? q?.er ?? null, aum: q?.aum ?? null,
      dollarVolume: q?.dollarVol ?? null, recommended, currency: symbol.includes(".") ? mkt.currency : "USD",
    };
  };
  const etf: EtfInfo = def.etf
    ? info(def.etf.symbol, def.etf.ter, true)
    : { symbol: "—", name: "No liquid ETF — use an index fund", price: null, expenseRatio: null, aum: null, dollarVolume: null, recommended: false };
  const alternatives = (def.alts ?? []).map((s, i) => info(s, null, !def.etf && i === 0));

  return {
    id: def.id, name: def.name, kind: def.kind, blurb: def.blurb,
    country: mkt.code, currency: mkt.currency, unit: "index", method: `Top-down: ${mkt.source}, year-end snapshots since 2014`,
    indexLevel: level, fairIndexLevel: fairValue?.mid ?? null, bondLabel: mkt.bond,
    etf, alternatives,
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
    rates: { treasury10y: yields.now, erp: ERP, discountRate: rr, live: yields.live },
    confidence,
    dataAsOf: { fundamentalsThrough: lastYear, prices: latest.date, refreshedAt: new Date().toISOString() },
    disclaimer: DISCLAIMER,
  };
}
