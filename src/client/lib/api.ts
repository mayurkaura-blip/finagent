// Client API helpers + shared types.

export interface Quote {
  symbol: string;
  name: string;
  assetType: string;
  price: number;
  changePct: number;
  currency: string;
  asOf: string;
  source: string;
}
export interface Technicals {
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  atr14: number | null;
  support: number | null;
  resistance: number | null;
  trend: "up" | "down" | "sideways";
  high52w: number | null;
  low52w: number | null;
}
export interface Targets {
  longTerm: { fairValueLow: number | null; fairValueHigh: number | null; buyBelow: number | null; rationale: string };
  shortTerm: { entry: number | null; stop: number | null; target: number | null; rationale: string };
  conviction: "low" | "medium" | "high";
  stance: "accumulate" | "hold" | "reduce" | "avoid" | "watch";
  asOf: string;
}
export interface Analysis {
  quote: Quote;
  technicals: Technicals;
  targets: Targets;
  signals: string[];
  disclaimer: string;
}
export type Sentiment = "positive" | "negative" | "neutral";
export interface NewsArticle {
  title: string;
  publisher: string;
  link: string;
  time: number;
  sentiment: Sentiment;
  score: number;
  risk: boolean;
  relatedTickers: string[];
}
export interface NewsResult {
  subject: string;
  articles: NewsArticle[];
  netSentiment: Sentiment;
  netScore: number;
  positive: number;
  negative: number;
  riskFlags: number;
  asOf: string;
  source: string;
}
export interface ScorecardCheck {
  label: string;
  status: "pass" | "partial" | "fail";
  detail: string;
}
export interface FinancialRow {
  year: number;
  revenue: number | null;
  netIncome: number | null;
  fcf: number | null;
  eps: number | null;
}
export interface ScorecardMetrics {
  roe?: number | null;
  roa?: number | null;
  grossMargin?: number | null;
  opMargin?: number | null;
  netMargin?: number | null;
  debtToEquity?: number | null;
  currentRatio?: number | null;
  fcf?: number | null;
  fcfToNI?: number | null;
  epsCagr?: number | null;
  revCagr?: number | null;
  pe?: number | null;
  pb?: number | null;
  pfcf?: number | null;
  eps?: number | null;
  bvps?: number | null;
  sharesOut?: number | null;
}
export interface Scorecard {
  symbol: string;
  name: string;
  covered: boolean;
  reason?: string;
  fiscalYear?: number;
  price?: number | null;
  grade: string;
  valuation: "undervalued" | "fairly valued" | "overvalued" | "unknown";
  stance: "buy-candidate" | "watch" | "wait-for-price" | "value-trap-risk" | "pass";
  verdict: string;
  marginOfSafety?: number | null;
  intrinsicLow?: number | null;
  intrinsicMid?: number | null;
  intrinsicHigh?: number | null;
  valuationNote?: string;
  intrinsicMethods: { label: string; value: number }[];
  metrics: ScorecardMetrics;
  checks: ScorecardCheck[];
  table: FinancialRow[];
  qualityScore?: number | null;
  asOf: string;
  source: string;
  disclaimer: string;
}
export interface ScreenerRow {
  symbol: string;
  name: string;
  grade: string;
  valuation: string;
  stance: string;
  price: number | null;
  roe: number | null;
  debtToEquity: number | null;
  fcf: number | null;
  pe: number | null;
  marginOfSafety: number | null;
  qualityScore: number | null;
}
export interface FilingRef {
  form: string;
  filingDate: string;
  reportDate: string;
  description: string;
  url: string;
}
export interface FilingsResult {
  symbol: string;
  name: string;
  filings: FilingRef[];
  summary: string;
  tone: string;
  covered: boolean;
  analyzedForm?: string;
  analyzedDate?: string;
  asOf: string;
  source: string;
}
export interface ConvictionPillar { name: string; score: number; max: number; detail: string }
export interface Conviction {
  symbol: string;
  name: string;
  assetType?: string;
  price?: number;
  score: number;
  rating: "strong-buy" | "buy" | "hold" | "reduce" | "avoid" | "no data";
  ratingLabel: string;
  pillars: ConvictionPillar[];
  bull: string[];
  bear: string[];
  summary: string;
  longTerm?: { fairValueLow: number | null; fairValueHigh: number | null; buyBelow: number | null };
  shortTerm?: { entry: number | null; stop: number | null; target: number | null };
  fundamentalsCovered?: boolean;
  grade?: string;
  valuation?: string;
  asOf: string;
  disclaimer: string;
}
export interface Alert {
  id: string;
  symbol: string;
  kind: string;
  severity: "info" | "positive" | "warning";
  title: string;
  detail: string;
  created_at: number;
  read: number;
}
export interface ChatModel {
  id: string;
  label: string;
  vendor: string;
  tagline: string;
  contextK: number;
  badge?: "recommended" | "fallback";
  reasoning: boolean;
}
export interface CompareSide {
  model: string;
  text: string;
  ms: number;
  error?: string;
}
export interface CompareResult {
  a: CompareSide;
  b: CompareSide;
  symbol: string | null;
}
// India market
export interface IndiaIndexQuote { symbol: string; label: string; short: string; price: number|null; changePct: number|null; asOf: string }
export interface NiftyScreenerRow { symbol: string; yahooSymbol: string; name: string; price: number|null; changePct: number|null; trend: string; rsi14: number|null; macdBull: boolean|null; stance: string; conviction: string; entry: number|null; stop: number|null; target: number|null; support: number|null; resistance: number|null }
export interface NiftyMover { symbol: string; name: string; price: number|null; changePct: number|null }
export interface IndiaMarketStatus { open: boolean; label: string; next: string }
export interface IndiaMarketData { indices: IndiaIndexQuote[]; movers: NiftyMover[]; marketOpen: boolean; asOf: string; marketStatus: IndiaMarketStatus }
// Day Trade Setup
export interface ORBResult { status: string; orbHigh: number|null; orbLow: number|null; orbMid: number|null; triggerPrice: number|null; triggerTime: string|null; currentPrice: number|null; asOf: string }
export interface ExitPlan { entry: number; stop: number; target: number; risk: number; rewardRisk: number; flatBy: string }
export interface TimeMachineResult { replays: number; targetHit: number; stopHit: number; neither: number; winRate: number|null; targetPct: number; stopPct: number; neitherPct: number; sessionsUsed: number; note: string }
export interface DayTradeSetup { symbol: string; orb: ORBResult; exitPlan: ExitPlan|null; timeMachine: TimeMachineResult|null; congressLink: string; congressSearchUrl: string; asOf: string; disclaimer: string }
export interface CleanCheck { id: string; label: string; status: "pass" | "fail" | "partial"; detail: string }
export interface CleanResult {
  symbol: string; name: string; covered: boolean; reason?: string;
  compliant: boolean; purityScore: number;
  checks: CleanCheck[]; disqualifiers: string[];
  asOf: string; source: string;
}
export interface CleanScreenerRow {
  symbol: string; name: string; purityScore: number;
  grade: string; valuation: string; stance: string;
  price: number | null; roe: number | null; debtToEquity: number | null;
  fcf: number | null; pe: number | null;
  marginOfSafety: number | null; qualityScore: number | null;
}
export interface EarningsInfo {
  symbol: string; available: boolean; reason?: string;
  next: string | null; isEstimate: boolean; last: string | null;
  epsEstimate?: number | null; epsLow?: number | null; epsHigh?: number | null;
  revenueEstimate?: number | null; revenueLow?: number | null; revenueHigh?: number | null;
  currency?: string; source: string;
}
export interface AnalystView {
  available: boolean; reason?: string; symbol: string; name?: string; industry?: string;
  marketCap?: number | null; consensus?: string;
  counts?: { strongBuy: number; buy: number; hold: number; sell: number; strongSell: number };
  period?: string; asOf: string; source: string;
}
export interface MacroSnapshot {
  available: boolean; reason?: string;
  series: { id: string; label: string; value: number | null; date: string | null; unit: string }[];
  regime?: string; asOf: string; source: string;
}
// Sector & index valuation
export type VerdictKey = "deep-value" | "undervalued" | "fair" | "overvalued" | "very-overvalued" | "unknown";
export interface EtfInfo { symbol: string; name: string; price: number | null; expenseRatio: number | null; aum: number | null; dollarVolume: number | null; recommended: boolean; currency?: string }
export interface SectorSummary {
  id: string; name: string; kind: "broad" | "sector" | "fund"; country?: string; etf: string; etfPrice: number | null; expenseRatio: number | null;
  pe: number | null; medianPE: number | null; priceToValue: number | null; centsPerDollar: number | null; discount: number | null;
  verdict: string; verdictKey: VerdictKey; grade: string; trendGrowth: number | null; confidence: string; buyZone: boolean; flags: number;
  caveat?: string;
  xcheck?: "verified" | "minor-differences" | "review" | "unavailable";
}
export interface XCheck { source: string; metric: string; ours: string; theirs: string; diff: number | null; status: "agree" | "minor" | "differs" | "info"; note?: string }
export interface CrossCheck {
  status: "verified" | "minor-differences" | "review" | "unavailable"; summary: string; checkedAt: string; checks: XCheck[];
  log: { week: string; status: string; ourPE: number | null; theirPE: number | null; ourCall: string; theirCall: string | null }[];
}
export interface BacktestBucket { label: string; n: number; mean: number | null; median: number | null; positive: number | null }
export interface BacktestHorizon {
  buckets: BacktestBucket[]; spreadCheapVsExpensive: number | null; rankIC: number | null; rankICPositiveYears: string; naiveIC: number | null;
  hitRateCheap: number | null; hitRateExpensive: number | null; buyZoneMean: number | null; allMean: number | null;
  withinIC: number | null; withinICPositive: string; timingSpread: number | null; timingPositive: string;
}
export interface BacktestResult {
  generatedAt: string; years: [number, number]; calls: number; indexes: number; markets: string[];
  horizons: { r3: BacktestHorizon; r5: BacktestHorizon };
  byMarket: { market: string; calls: number; rankIC5: number | null; spread5: number | null }[];
  conclusions: string[]; caveats: string[];
}
export interface SectorList { status: "building" | "refreshing" | "ready"; running: boolean; progress: number; total: number; rows: SectorSummary[]; asOf?: string }
export interface CountryRef { code: string; name: string; flag: string; currency: string; source: string; status: "live" | "soon"; headline: string; tables?: { broad: string; sector: string } }
export interface FundAnalysis {
  kind: "fund"; id: string; symbol: string; name: string; provider: string; mix: string; blurb: string;
  currency: string; price: number | null; expenseRatio: number | null; aum: number | null;
  stockWeight: number; bondWeight: number; cashWeight: number;
  components: { symbol: string; name: string; weight: number; sleeve: string; mapsTo: string; pe: number | null; pv: number | null; verdict: string; verdictKey: VerdictKey; yield?: number | null }[];
  lookThrough: { pe: number | null; equityPV: number | null; fundPV: number | null; verdict: string; verdictKey: VerdictKey; discount: number | null; fairPrice: number | null; coverage: number };
  bonds: { weight: number; yield: number | null };
  reasons: string[]; flags: { level: "warn" | "info"; text: string }[]; holdingsAsOf: string; disclaimer: string;
}
export interface CountryCard {
  code: string; name: string; flag: string; currency: string; source: string; status: "ready" | "building" | "soon";
  headline: SectorSummary | null; headlineLevel: number | null; fairLevel: number | null; y10: number | null;
  count: number; cheapest: SectorSummary | null; buyZone: number;
}
export interface MarketList { country: CountryRef; status: "building" | "refreshing" | "ready" | "soon"; running?: boolean; progress?: number; total?: number; rows: SectorSummary[] }
export interface SectorAnalysis {
  id: string; name: string; kind: "broad" | "sector"; blurb: string;
  country?: string; currency?: string; unit?: "aggregate" | "index"; method?: string; indexLevel?: number | null; fairIndexLevel?: number | null; bondLabel?: string;
  anchor?: { source: "bottom-up" | "world-pe"; scale: number | null; bottomUpMedian: number | null; trendSource: "bottom-up" | "index-level" };
  crossCheck?: CrossCheck; track?: { year: number; pv: number; verdictKey: VerdictKey; r3: number | null; r5: number | null }[];
  etf: EtfInfo; alternatives: EtfInfo[]; constituents: number; coverage: number; holdingsAsOf: string;
  current: { marketCap: number; earningsTTM: number; pe: number; earningsYield: number } | null;
  history: { year: number; pe: number | null; earnings: number | null; growth: number | null; earningsIndex: number | null; coverage: number; y10: number | null }[];
  stats: {
    medianPE: number | null; avgPE: number | null; minPE: number | null; maxPE: number | null; pePercentile: number | null; peYears: number;
    cagr10: number | null; trendGrowth: number | null; trendR2: number | null; lastYoY: number | null; ttmGrowth: number | null;
  };
  fairEarnings: { ttm: number; trend: number | null; normalized: number; vsTrend: number | null; rule: string } | null;
  methods: { key: string; label: string; value: number; impliedPE: number; detail: string }[];
  fairValue: { low: number; mid: number; high: number; fairPE: number } | null;
  priceToValue: number | null; discount: number | null; centsPerDollar: number | null; etfFairPrice: number | null;
  verdict: string; verdictKey: VerdictKey; buyZone: boolean;
  reasons: string[]; flags: { level: "warn" | "info"; text: string }[];
  quality: { grade: string; score: number; roe: number | null; roeAvg: number | null; netMargin: number | null; cashConversion: number | null; checks: { label: string; status: "pass" | "partial" | "fail"; detail: string }[] };
  rates: { treasury10y: number; erp: number; discountRate: number; live: boolean };
  confidence: "high" | "medium" | "low";
  dataAsOf: { fundamentalsThrough: number; prices: string; refreshedAt: string };
  disclaimer: string;
}
export interface SearchHit { symbol: string; name: string; assetType: string }

// ---- Investment Portfolio
export interface PfHolding { symbol: string; weight: number; role?: string; why?: string }
export interface PfMetrics {
  start: string; end: string; years: number; cagr: number; vol: number; sharpe: number | null; maxDD: number; maxDDPeriod: string;
  worstYear: { year: number; r: number }; bestYear: { year: number; r: number }; worst12m: number;
  stress: { label: string; r: number | null }[]; yearly: { year: number; r: number }[]; growth: { year: number; value: number }[];
}
export interface PfAnalysis {
  market: "US" | "IN"; base: string; amount: number;
  holdings: {
    symbol: string; name: string; weight: number; amount: number; price: number | null; units: number | null; expenseRatio: number | null;
    assetClass: string; classLabel: string; role?: string; why?: string; riskShare: number | null;
    lens: { kind: "index" | "stock" | "none"; verdict?: string; verdictKey?: string; detail?: string; grade?: string; buyZone?: boolean };
  }[];
  weightedFee: number | null; backtest: PfMetrics | null; benchmarks: { name: string; metrics: PfMetrics }[];
  seasons: { name: string; share: number }[]; seasonBalance: number | null;
  insights: { level: "good" | "warn" | "info"; text: string }[]; notes: string[]; disclaimer: string;
}
export interface PfTemplate {
  id: "all-weather" | "buffett-rule" | "buffett-today"; name: string; author: string; tagline: string;
  philosophy: string[]; rules: string[]; holdings: PfHolding[]; analysis: PfAnalysis;
}
export interface FearGreed { value: number; classification: string; asOf: string; market: string; source: string }
export interface Conversation { id: string; title: string; created_at: number; updated_at: number }
export interface WatchRow {
  symbol: string;
  asset_type: string;
  target_horizon: string;
  note: string;
  added_at: number;
  target_price?: number | null;
  earnings_next?: string;
  earnings_estimate?: boolean;
  price?: number;
  changePct?: number;
  stance?: string;
  conviction?: string;
  error?: boolean;
}

async function j<T>(url: string, opts?: RequestInit): Promise<T> {
  const r = await fetch(url, opts);
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw new Error((e as any).error || r.statusText);
  }
  return r.json() as Promise<T>;
}

export const api = {
  config: () => j<{ sitekey: string }>("/api/config"),
  verify: (token: string) =>
    j<{ ok: boolean }>("/api/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    }),
  portfolioRecommended: (market: "US" | "IN", amount: number) =>
    j<{ market: string; amount: number; portfolios: PfTemplate[]; asOf: string }>(`/api/portfolio/recommended?market=${market}&amount=${amount}`),
  portfolioAnalyze: (body: { holdings: { symbol: string; weight: number }[]; amount: number; market: "US" | "IN" }) =>
    j<PfAnalysis>("/api/portfolio/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  search: (q: string) => j<{ results: SearchHit[] }>(`/api/search?q=${encodeURIComponent(q)}`),
  analyze: (symbol: string) => j<Analysis>(`/api/analyze?symbol=${encodeURIComponent(symbol)}`),
  fearGreed: () => j<FearGreed>("/api/fear-greed"),
  news: (symbol: string) => j<NewsResult>(`/api/news?symbol=${encodeURIComponent(symbol)}`),
  fundamentals: (symbol: string) => j<Scorecard>(`/api/fundamentals?symbol=${encodeURIComponent(symbol)}`),
  screener: () => j<{ rows: ScreenerRow[]; asOf: string; source: string }>("/api/screener"),
  clean: (symbol: string) => j<CleanResult>(`/api/clean?symbol=${encodeURIComponent(symbol)}`),
  cleanScreener: () => j<{ rows: CleanScreenerRow[]; asOf: string; source: string }>("/api/clean-screener"),
  filings: (symbol: string) => j<FilingsResult>(`/api/filings?symbol=${encodeURIComponent(symbol)}`),
  indiaIndices: () => j<IndiaMarketData>("/api/india-indices"),
  indiaScreener: (index: "nifty" | "sensex" = "nifty") =>
    j<{ index: string; rows: NiftyScreenerRow[]; asOf: string }>(`/api/india-screener?index=${index}`),
  earnings: (symbol: string) => j<EarningsInfo>(`/api/earnings?symbol=${encodeURIComponent(symbol)}`),
  analyst: (symbol: string) => j<AnalystView>(`/api/analyst?symbol=${encodeURIComponent(symbol)}`),
  macro: () => j<MacroSnapshot>("/api/macro"),
  sectors: () => j<SectorList>("/api/sectors"),
  markets: () => j<{ countries: CountryCard[]; running: boolean; progress: number; total: number }>("/api/markets"),
  market: (code: string) => j<MarketList>(`/api/markets/${encodeURIComponent(code)}`),
  backtest: () => j<BacktestResult>("/api/backtest"),
  marketIndex: (code: string, id: string) => j<SectorAnalysis | FundAnalysis>(`/api/markets/${encodeURIComponent(code)}/${encodeURIComponent(id)}`),
  sector: (id: string) => j<SectorAnalysis>(`/api/sectors/${encodeURIComponent(id)}`),
  daySetup: (symbol: string) => j<DayTradeSetup>(`/api/daysetup?symbol=${encodeURIComponent(symbol)}`),
  timeMachine: (symbol: string, entry: number, stop: number, target: number) =>
    j<TimeMachineResult>(`/api/timemachine?symbol=${encodeURIComponent(symbol)}&entry=${entry}&stop=${stop}&target=${target}`),
  conviction: (symbol: string) => j<Conviction>(`/api/conviction?symbol=${encodeURIComponent(symbol)}`),
  models: () => j<{ models: ChatModel[] }>("/api/models"),
  compare: (message: string, symbol: string | null, models: [string, string]) =>
    j<CompareResult>("/api/compare", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, symbol, models }),
    }),
  alerts: () => j<{ alerts: Alert[]; unread: number }>("/api/alerts"),
  markAlertsRead: () => fetch("/api/alerts/read", { method: "POST" }).then((r) => r.json()),
  runMonitor: () => fetch("/api/alerts/run", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean; newAlerts: number }>),
  testEmail: () => fetch("/api/alerts/test", { method: "POST" }).then((r) => r.json() as Promise<{ sent: boolean; reason?: string }>),
  conversations: () => j<{ conversations: Conversation[] }>("/api/conversations"),
  conversation: (id: string) => j<{ messages: { role: string; content: string; created_at: number }[] }>(`/api/conversations/${id}`),
  deleteConversation: (id: string) => j<{ ok: boolean }>(`/api/conversations/${id}`, { method: "DELETE" }),
  watchlist: (analyze = false) => j<{ watchlist: WatchRow[] }>(`/api/watchlist${analyze ? "?analyze=1" : ""}`),
  addWatch: (symbol: string, target_horizon = "both", note = "") =>
    j<{ ok: boolean; symbol: string; asset_type: string }>("/api/watchlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ symbol, target_horizon, note }),
    }),
  removeWatch: (symbol: string) => j<{ ok: boolean }>(`/api/watchlist/${encodeURIComponent(symbol)}`, { method: "DELETE" }),
  setTarget: (symbol: string, target_price: number | null) =>
    j<{ ok: boolean; symbol: string; target_price: number | null }>("/api/watchlist/target", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ symbol, target_price }),
    }),
};

// Streaming chat. Calls onDelta with each text chunk; resolves with conversationId.
export async function streamChat(
  body: {
    conversationId?: string; symbol?: string; message: string; model?: string;
    market?: { country: string; id?: string };
    portfolio?: { holdings: { symbol: string; weight: number }[]; amount: number; market: "US" | "IN" };
  },
  onDelta: (full: string) => void,
): Promise<string | null> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const convId = res.headers.get("x-conversation-id");
  if (!res.body) return convId;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
    onDelta(text);
  }
  return convId;
}
