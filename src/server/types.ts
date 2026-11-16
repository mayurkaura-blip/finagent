// Shared types for the FinAgent server.
import type { StockChatAgent } from "./agent";

export interface Env {
  AI: Ai;
  STOCK_AGENT: DurableObjectNamespace<StockChatAgent>;
  ASSETS: Fetcher;
  AI_MODEL: string;
  AI_FALLBACK_MODEL?: string;
  AI_GATEWAY_ID?: string;
  CF_AIG_TOKEN?: string; // AI Gateway auth token (secret) for the compat endpoint
  CF_ACCOUNT_ID?: string; // optional override; defaults to the hardcoded account id
  TURNSTILE_SITEKEY: string;
  TURNSTILE_SECRET_KEY?: string;
  MARKET_API_KEY?: string; // optional upgrade seam (FMP/Finnhub/etc.)
  FRED_API_KEY?: string; // St. Louis Fed FRED — macro series (rates/CPI/USD)
  FINNHUB_API_KEY?: string; // Finnhub — analyst consensus + company profile
  SEND_EMAIL?: unknown; // Cloudflare Email send binding (present once email is onboarded)
  ALERT_EMAIL?: string; // recipient for watchlist alert emails
  EMAIL_FROM?: string; // sender address on an Email-Service-onboarded (sub)domain
}

export type Role = "user" | "assistant" | "system";
export interface ChatMessage {
  role: Role;
  content: string;
}

export type AssetType =
  | "equity"
  | "etf"
  | "crypto"
  | "commodity"
  | "index"
  | "sector";

export interface Quote {
  symbol: string; // canonical display symbol, e.g. AAPL, BTC, GOLD
  name: string;
  assetType: AssetType;
  price: number;
  changePct: number; // 24h / daily % change
  currency: string;
  asOf: string; // ISO timestamp
  source: string; // data provider label
}

export interface Candle {
  t: number; // epoch seconds
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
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

export interface TargetBlock {
  entry: number | null;
  stop: number | null;
  target: number | null;
  rationale: string;
}

export interface ValueBlock {
  fairValueLow: number | null;
  fairValueHigh: number | null;
  buyBelow: number | null;
  rationale: string;
}

export interface Targets {
  longTerm: ValueBlock;
  shortTerm: TargetBlock;
  conviction: "low" | "medium" | "high";
  stance: "accumulate" | "hold" | "reduce" | "avoid" | "watch";
  asOf: string;
}

export interface Analysis {
  quote: Quote;
  technicals: Technicals;
  targets: Targets;
  signals: string[];
  spark?: number[]; // recent closes for a UI sparkline
  disclaimer: string;
}

export interface FearGreed {
  value: number;
  classification: string;
  asOf: string;
  market: "crypto" | "stocks";
  source: string;
}

export interface WatchItem {
  symbol: string;
  asset_type: AssetType;
  target_horizon: "long" | "short" | "both";
  note: string;
  added_at: number;
  target_price?: number | null;
}

export type Sentiment = "positive" | "negative" | "neutral";

export interface NewsArticle {
  title: string;
  publisher: string;
  link: string;
  time: number; // epoch ms (0 if unknown)
  sentiment: Sentiment;
  score: number; // net bull−bear keyword hits
  risk: boolean; // geopolitical / event risk flag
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
  roic?: number | null;
  ownerEarnings?: number | null;
}

export interface Scorecard {
  symbol: string;
  name: string;
  covered: boolean;
  reason?: string;
  fiscalYear?: number;
  price?: number | null;
  grade: string; // A | B | C | D | F | N/A
  valuation: "undervalued" | "fairly valued" | "overvalued" | "unknown";
  stance: "buy-candidate" | "watch" | "wait-for-price" | "value-trap-risk" | "pass";
  verdict: string;
  marginOfSafety?: number | null;
  intrinsicLow?: number | null;
  intrinsicMid?: number | null;
  intrinsicHigh?: number | null;
  valuationNote?: string;
  intrinsicMethods: { label: string; value: number }[];
  sector?: string;
  sectorLabel?: string;
  sicDesc?: string;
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

// ---------------------------------------------------------------- Clean Picks
// ---------------------------------------------------------------- Day Trade Setup
export interface ORBResult {
  status: "pre-open" | "forming" | "triggered" | "waiting" | "expired" | "market-closed" | "no-data";
  orbHigh: number | null;
  orbLow: number | null;
  orbMid: number | null;
  triggerPrice: number | null;
  triggerTime: string | null;
  currentPrice: number | null;
  asOf: string;
}

export interface ExitPlan {
  entry: number;
  stop: number;
  target: number;
  risk: number;
  rewardRisk: number;
  flatBy: string;
}

export interface TimeMachineResult {
  replays: number;
  targetHit: number;
  stopHit: number;
  neither: number;
  winRate: number | null;
  targetPct: number;
  stopPct: number;
  neitherPct: number;
  sessionsUsed: number;
  note: string;
}

export interface DayTradeSetup {
  symbol: string;
  orb: ORBResult;
  exitPlan: ExitPlan | null;
  timeMachine: TimeMachineResult | null;
  congressLink: string;
  congressSearchUrl: string;
  asOf: string;
  disclaimer: string;
}

export interface CleanCheck {
  id: string;
  label: string;
  status: "pass" | "fail" | "partial";
  detail: string;
}

export interface CleanResult {
  symbol: string;
  name: string;
  covered: boolean;
  reason?: string;
  compliant: boolean;
  purityScore: number; // 0-100
  checks: CleanCheck[];
  disqualifiers: string[];
  asOf: string;
  source: string;
}

export interface CleanScreenerRow {
  symbol: string;
  name: string;
  purityScore: number;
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

export interface ConvictionPillar {
  name: string;
  score: number;
  max: number;
  detail: string;
}

export interface Conviction {
  symbol: string;
  name: string;
  assetType?: AssetType;
  price?: number;
  score: number; // 0..100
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
  kind: string; // 'rating' | 'price' | 'valuation' | 'filing' | 'move' | 'technical'
  severity: "info" | "positive" | "warning";
  title: string;
  detail: string;
  created_at: number;
  read: number;
}

export const DISCLAIMER =
  "Educational information only — not financial advice and not from a registered investment adviser. Markets carry risk; verify independently before acting.";
