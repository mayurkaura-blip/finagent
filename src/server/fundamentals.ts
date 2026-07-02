// Fundamentals + Buffett-style value scorecard, sourced from SEC EDGAR (keyless,
// the actual filings). US 10-K/10-Q filers only. Everything here is computed from
// real reported numbers; the LLM only narrates the result.

import { getChart } from "./market";
import { DISCLAIMER } from "./types";
import type { Scorecard, ScorecardCheck, FinancialRow, ScreenerRow } from "./types";

const SEC_UA = "FinAgent research (mayurkaura@cloudflare.com)";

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

async function secFetch(url: string): Promise<any> {
  const r = await fetch(url, { headers: { "User-Agent": SEC_UA, Accept: "application/json" } });
  if (!r.ok) throw new Error(`SEC ${r.status} for ${url}`);
  return r.json();
}

// ---------------------------------------------------------------- ticker -> CIK
let tickerMap: Record<string, { cik: string; title: string }> | null = null;
async function loadTickerMap(): Promise<Record<string, { cik: string; title: string }>> {
  if (tickerMap) return tickerMap;
  const json = await secFetch("https://www.sec.gov/files/company_tickers.json");
  const map: Record<string, { cik: string; title: string }> = {};
  for (const k of Object.keys(json)) {
    const row = json[k];
    if (!row?.ticker) continue;
    map[row.ticker.toUpperCase()] = {
      cik: String(row.cik_str).padStart(10, "0"),
      title: row.title || row.ticker,
    };
  }
  tickerMap = map;
  return map;
}

export async function resolveCIK(ticker: string): Promise<{ cik: string; title: string } | null> {
  const map = await cached("sec:tickers", 24 * 60 * 60_000, loadTickerMap);
  return map[ticker.trim().toUpperCase()] ?? null;
}

// ---------------------------------------------------------------- sector
export type Sector = "bank" | "insurance" | "reit" | "financial" | "general";

// Classify by SIC code from SEC submissions. Banks/insurers/REITs need a
// different value model than operating companies (FCF & DCF don't apply the
// same way; book value and ROA/ROE matter more).
function classifySIC(sic: number): Sector {
  if (sic >= 6020 && sic <= 6199) return "bank";
  if (sic === 6712 || sic === 6022 || sic === 6021) return "bank";
  if (sic >= 6300 && sic <= 6411) return "insurance";
  if (sic === 6798 || (sic >= 6500 && sic <= 6599)) return "reit";
  if ((sic >= 6200 && sic <= 6299) || (sic >= 6700 && sic <= 6799)) return "financial";
  return "general";
}

async function getSector(cik: string): Promise<{ sector: Sector; sic: number; sicDesc: string }> {
  return cached(`sic:${cik}`, 7 * 24 * 60 * 60_000, async () => {
    try {
      const sub = await secFetch(`https://data.sec.gov/submissions/CIK${cik}.json`);
      const sic = Number(sub?.sic) || 0;
      return { sector: classifySIC(sic), sic, sicDesc: sub?.sicDescription || "" };
    } catch {
      return { sector: "general" as Sector, sic: 0, sicDesc: "" };
    }
  });
}

// ---------------------------------------------------------------- concept extraction
type Pt = { fy: number; end: string; val: number; filed: string };

// Pull an annual (FY) series for the first matching concept. Handles both flow
// concepts (start+end ~1yr) and instant balance-sheet concepts (end only).
// Dedupes by period-end, keeping the latest-filed value.
function annualSeries(facts: any, concepts: string[], unit = "USD"): Pt[] {
  const gaap = facts?.facts?.["us-gaap"] ?? {};
  for (const concept of concepts) {
    const node = gaap[concept];
    const series = node?.units?.[unit];
    if (!Array.isArray(series) || !series.length) continue;
    const byEnd = new Map<string, Pt>();
    for (const x of series) {
      if (x.form !== "10-K") continue;
      // Flow concepts: require ~annual span. Instant concepts: no start.
      if (x.start) {
        const days = (Date.parse(x.end) - Date.parse(x.start)) / 86_400_000;
        if (days < 300 || days > 400) continue;
      }
      const prev = byEnd.get(x.end);
      if (!prev || Date.parse(x.filed) > Date.parse(prev.filed)) {
        // Use the PERIOD-END year as the fiscal-year label — SEC's `fy` field is
        // the year of the *filing*, so prior-year comparatives would otherwise all
        // get mislabeled with the latest filing's year.
        byEnd.set(x.end, { fy: new Date(x.end).getFullYear(), end: x.end, val: x.val, filed: x.filed });
      }
    }
    const out = [...byEnd.values()].sort((a, b) => Date.parse(a.end) - Date.parse(b.end));
    if (out.length) return out;
  }
  return [];
}

const C = {
  revenue: ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"],
  netIncome: ["NetIncomeLoss"],
  grossProfit: ["GrossProfit"],
  opIncome: ["OperatingIncomeLoss"],
  equity: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
  assets: ["Assets"],
  liabilities: ["Liabilities"],
  curAssets: ["AssetsCurrent"],
  curLiab: ["LiabilitiesCurrent"],
  ltDebt: ["LongTermDebtNoncurrent", "LongTermDebt"],
  ocf: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
  capex: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
  eps: ["EarningsPerShareDiluted", "EarningsPerShareBasic"],
  shares: ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfSharesOutstandingBasic"],
  dna: ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization"],
  pretax: ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"],
  tax: ["IncomeTaxExpenseBenefit"],
};

function last<T>(a: T[]): T | undefined {
  return a.length ? a[a.length - 1] : undefined;
}
function cagr(first: number, lastVal: number, years: number): number | null {
  if (first <= 0 || lastVal <= 0 || years <= 0) return null;
  return (Math.pow(lastVal / first, 1 / years) - 1) * 100;
}
function round(n: number | null | undefined, dp = 2): number | null {
  if (n == null || !isFinite(n)) return null;
  const f = Math.pow(10, dp);
  return Math.round(n * f) / f;
}

// ---------------------------------------------------------------- scorecard
export async function getScorecard(ticker: string, priceOverride?: number): Promise<Scorecard> {
  const sym = ticker.trim().toUpperCase();
  return cached(`score:${sym}`, 12 * 60 * 60_000, async () => buildScorecard(sym, priceOverride));
}

async function buildScorecard(sym: string, priceOverride?: number): Promise<Scorecard> {
  const ref = await resolveCIK(sym);
  if (!ref) {
    return notCovered(sym, "No SEC filings found — fundamentals cover US-listed 10-K filers only (not ETFs, crypto, or foreign issuers).");
  }
  const [facts, sectorInfo] = await Promise.all([
    cached(`facts:${ref.cik}`, 12 * 60 * 60_000, () =>
      secFetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${ref.cik}.json`),
    ),
    getSector(ref.cik),
  ]);
  const { sector, sicDesc } = sectorInfo;
  const isFinancial = sector === "bank" || sector === "insurance" || sector === "financial";
  const sectorLabel =
    sector === "bank" ? "Bank" : sector === "insurance" ? "Insurer" : sector === "reit" ? "REIT" : sector === "financial" ? "Financial" : "Company";

  const revenue = annualSeries(facts, C.revenue);
  const netIncome = annualSeries(facts, C.netIncome);
  const grossProfit = annualSeries(facts, C.grossProfit);
  const opIncome = annualSeries(facts, C.opIncome);
  const equity = annualSeries(facts, C.equity);
  const assets = annualSeries(facts, C.assets);
  const liabilities = annualSeries(facts, C.liabilities);
  const curAssets = annualSeries(facts, C.curAssets);
  const curLiab = annualSeries(facts, C.curLiab);
  const ltDebt = annualSeries(facts, C.ltDebt);
  const ocf = annualSeries(facts, C.ocf);
  const capex = annualSeries(facts, C.capex);
  const dna = annualSeries(facts, C.dna);
  const pretax = annualSeries(facts, C.pretax);
  const tax = annualSeries(facts, C.tax);
  const epsSeries = annualSeries(facts, C.eps, "USD/shares");

  if (!netIncome.length || !equity.length) {
    return notCovered(sym, "SEC data found but key financials are incomplete for a reliable scorecard.");
  }

  // Shares outstanding (recent, for per-share figures).
  let shares = 0;
  const dei = facts?.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares;
  if (Array.isArray(dei) && dei.length) shares = dei[dei.length - 1].val;
  if (!shares) {
    const ws = annualSeries(facts, C.shares, "shares");
    shares = last(ws)?.val ?? 0;
  }

  const ni = last(netIncome)!;
  const eq = last(equity)!;
  const fyYear = ni.fy;

  // ---- profitability ----
  const roe = (ni.val / eq.val) * 100;
  const totalAssets = last(assets)?.val ?? 0;
  const roa = totalAssets ? (ni.val / totalAssets) * 100 : null;
  const rev = last(revenue)?.val ?? 0;
  const grossMargin = rev && last(grossProfit) ? (last(grossProfit)!.val / rev) * 100 : null;
  const opMargin = rev && last(opIncome) ? (last(opIncome)!.val / rev) * 100 : null;
  const netMargin = rev ? (ni.val / rev) * 100 : null;

  // ---- balance sheet / debt ----
  const debt = last(ltDebt)?.val ?? 0;
  const debtToEquity = eq.val ? debt / eq.val : null;
  const currentRatio = last(curAssets) && last(curLiab) && last(curLiab)!.val ? last(curAssets)!.val / last(curLiab)!.val : null;
  const debtToNI = ni.val > 0 ? debt / ni.val : null;

  // ---- cash flow ----
  const ocfV = last(ocf)?.val ?? null;
  const capexV = last(capex)?.val ?? 0;
  const fcf = ocfV != null ? ocfV - capexV : null;
  const fcfToNI = fcf != null && ni.val > 0 ? fcf / ni.val : null;

  // Negative equity (often buyback-driven, e.g. MCD/LOW) makes ROE/D-E nonsensical.
  const negativeEquity = eq.val <= 0;

  // Owner earnings (Buffett): net income + D&A − capex. Approximates the cash an
  // owner could pull out without harming the business.
  const dnaV = last(dna)?.val ?? null;
  const ownerEarnings = dnaV != null ? ni.val + dnaV - capexV : fcf;

  // ROIC = NOPAT / invested capital (debt + equity). Buffett's favorite quality
  // gauge; meaningful for operating companies, not banks.
  const pretaxV = last(pretax)?.val ?? null;
  const taxV = last(tax)?.val ?? null;
  const taxRate = pretaxV && pretaxV > 0 && taxV != null ? Math.min(Math.max(taxV / pretaxV, 0), 0.4) : 0.21;
  const opInc = last(opIncome)?.val ?? null;
  const investedCapital = (last(ltDebt)?.val ?? 0) + (eq.val > 0 ? eq.val : 0);
  const roic = !isFinancial && opInc != null && investedCapital > 0 ? (opInc * (1 - taxRate)) / investedCapital * 100 : null;

  // ---- consistency / growth ----
  const last5NI = netIncome.slice(-5);
  const allProfitable = last5NI.length >= 3 && last5NI.every((p) => p.val > 0);
  const epsFirst = epsSeries.length >= 2 ? epsSeries[Math.max(0, epsSeries.length - 6)] : null;
  const epsLast = last(epsSeries);
  const epsCagr = epsFirst && epsLast ? cagr(epsFirst.val, epsLast.val, Math.min(5, epsSeries.length - 1)) : null;
  const revFirst = revenue.length >= 2 ? revenue[Math.max(0, revenue.length - 6)] : null;
  const revLast = last(revenue);
  const revCagr = revFirst && revLast ? cagr(revFirst.val, revLast.val, Math.min(5, revenue.length - 1)) : null;

  // ---- valuation ----
  let price = priceOverride ?? 0;
  if (!price) {
    try {
      price = (await getChart(sym, "5d")).quote.price;
    } catch {
      price = 0;
    }
  }
  const eps = epsLast?.val ?? (shares ? ni.val / shares : null);
  const bvps = shares ? eq.val / shares : null;
  const fcfPerShare = shares && fcf != null ? fcf / shares : null;
  const pe = price && eps && eps > 0 ? price / eps : null;
  const pb = price && bvps && bvps > 0 ? price / bvps : null;
  const pfcf = price && fcfPerShare && fcfPerShare > 0 ? price / fcfPerShare : null;

  // Intrinsic value: blend earnings power, a conservative 10-yr FCF DCF, and
  // (only when meaningful) the Graham Number. Each is an estimate → present a range.
  // NOTE: the Graham Number relies on book value, which buybacks/intangibles can
  // distort badly (e.g. Apple's equity is shrunk by buybacks → BVPS < EPS, making
  // the formula spit out an absurdly low number). Drop it for those names.
  const equityDistorted =
    roe > 40 ||
    (debtToEquity != null && debtToEquity > 1.5) ||
    (bvps != null && eps != null && bvps < eps);
  let valuationNote = "";
  const ivMethods: { label: string; value: number }[] = [];

  if (eps && eps > 0) {
    // Graham's growth-adjusted value: EPS x (8.5 + 1.5g), conservatively capped.
    const g = Math.min(Math.max(epsCagr ?? revCagr ?? 6, 0), 12);
    const mult = Math.min(8.5 + 1.5 * g, 22);
    ivMethods.push({ label: `Earnings power (${mult.toFixed(0)}x)`, value: eps * mult });
  }
  if (!isFinancial && fcfPerShare && fcfPerShare > 0) {
    const g = Math.min(Math.max((epsCagr ?? revCagr ?? 5) / 100, 0.02), 0.1);
    const discount = 0.1;
    const term = 0.025;
    let pv = 0;
    let cf = fcfPerShare;
    for (let y = 1; y <= 10; y++) {
      cf *= 1 + g;
      pv += cf / Math.pow(1 + discount, y);
    }
    const terminal = (cf * (1 + term)) / (discount - term);
    pv += terminal / Math.pow(1 + discount, 10);
    ivMethods.push({ label: "10-yr DCF (FCF)", value: pv });
  }
  if (isFinancial && bvps && bvps > 0 && roe > 0) {
    // Banks/insurers are valued on book: justified P/B = ROE ÷ cost-of-equity (~10%).
    const justifiedPB = Math.min(Math.max(roe / 100 / 0.1, 0.5), 3);
    ivMethods.push({ label: "Justified P/B (ROE)", value: justifiedPB * bvps });
    valuationNote = `Valued on a ${sectorLabel.toLowerCase()} basis — book value and ROE drive the estimate; free-cash-flow DCF doesn't apply to financials.`;
  }
  if (eps && eps > 0 && bvps && bvps > 0 && !equityDistorted) {
    ivMethods.push({ label: "Graham Number", value: Math.sqrt(22.5 * eps * bvps) });
  } else if (equityDistorted) {
    valuationNote = "Graham Number omitted — book value distorted by buybacks/intangibles, so earnings power and cash-flow DCF anchor the estimate.";
  }

  const ivVals = ivMethods.map((m) => m.value).sort((a, b) => a - b);
  const ivLow = ivVals.length ? ivVals[0] : null;
  const ivHigh = ivVals.length ? ivVals[ivVals.length - 1] : null;
  // Average (not median) is more stable for the 2–3 methods we keep.
  const ivMid = ivVals.length ? ivVals.reduce((a, b) => a + b, 0) / ivVals.length : null;
  const marginOfSafety = ivMid && price ? ((ivMid - price) / ivMid) * 100 : null;

  // ---- checklist ----
  const checks: ScorecardCheck[] = [];
  const push = (label: string, pass: "pass" | "partial" | "fail", detail: string) => checks.push({ label, status: pass, detail });

  // 1. Returns on capital — negative equity (buyback-driven) makes ROE nonsensical,
  //    so lean on ROA/ROIC. For operating companies ROIC is the cleanest gauge.
  if (negativeEquity) {
    if (roa != null && roa >= 10) push("High returns on capital", "pass", `ROA ${round(roa, 0)}%${roic != null ? `, ROIC ${round(roic, 0)}%` : ""} — equity negative from buybacks, so ROE isn't meaningful`);
    else if (roa != null && roa >= 5) push("High returns on capital", "partial", `ROA ${round(roa, 0)}%${roic != null ? `, ROIC ${round(roic, 0)}%` : ""} — equity negative from buybacks (ROE n/a)`);
    else push("High returns on capital", "partial", `Equity negative from buybacks — ROE not meaningful${roa != null ? `; ROA ${round(roa, 0)}%` : ""}`);
  } else {
    const roicOk = roic == null || roic >= 12;
    if (roe >= 15 && (roa == null || roa >= 7) && roicOk) push("High returns on capital", "pass", `ROE ${round(roe, 0)}%${roa != null ? `, ROA ${round(roa, 0)}%` : ""}${roic != null ? `, ROIC ${round(roic, 0)}%` : ""}${roe > 60 ? " (ROE buyback-lifted; ROA/ROIC confirm)" : ""}`);
    else if (roe >= 10 || (roic != null && roic >= 10)) push("High returns on capital", "partial", `ROE ${round(roe, 0)}%${roa != null ? `, ROA ${round(roa, 0)}%` : ""}${roic != null ? `, ROIC ${round(roic, 0)}%` : ""}`);
    else push("High returns on capital", "fail", `ROE ${round(roe, 0)}%${roic != null ? `, ROIC ${round(roic, 0)}%` : ""} below Buffett's ~15% bar`);
  }

  // 2. Durable margins
  if (grossMargin != null && grossMargin >= 40 && (opMargin == null || opMargin >= 15)) push("Healthy, durable margins", "pass", `Gross ${round(grossMargin, 0)}%${opMargin != null ? `, operating ${round(opMargin, 0)}%` : ""}`);
  else if (grossMargin != null && grossMargin >= 25) push("Healthy, durable margins", "partial", `Gross ${round(grossMargin, 0)}%${opMargin != null ? `, operating ${round(opMargin, 0)}%` : ""}`);
  else if (netMargin != null && netMargin >= 10) push("Healthy, durable margins", "partial", `Net margin ${round(netMargin, 0)}%`);
  else push("Healthy, durable margins", "fail", grossMargin != null ? `Gross margin ${round(grossMargin, 0)}% is thin` : "Margin data unavailable");

  // 3. Conservative debt — leverage is inherent to banks/insurers (not a red flag),
  //    and negative equity makes the ratio meaningless; judge those differently.
  if (isFinancial) {
    push("Conservative debt", "partial", `${sectorLabel} — leverage is core to the business model, so debt/equity isn't a clean quality signal here`);
  } else if (negativeEquity) {
    push("Conservative debt", "partial", `Debt/equity not meaningful (equity negative from buybacks)${debtToNI != null ? `; LT debt ${round(debtToNI, 1)}x earnings` : ""}`);
  } else if (debtToEquity != null && debtToEquity < 0.5) push("Conservative debt", "pass", `Debt/equity ${round(debtToEquity, 2)}${debtToNI != null ? `, LT debt ${round(debtToNI, 1)}x earnings` : ""}`);
  else if (debtToEquity != null && debtToEquity < 1.0) push("Conservative debt", "partial", `Debt/equity ${round(debtToEquity, 2)}`);
  else if (debtToEquity != null) push("Conservative debt", "fail", `Debt/equity ${round(debtToEquity, 2)} is high`);
  else push("Conservative debt", "partial", "Debt data limited");

  // 4. Strong cash generation — FCF (operating cash − capex) works for operating
  //    companies but NOT banks/insurers (distorted by lending/float flows). Use ROA there.
  if (isFinancial) {
    if (roa != null && roa >= 1.2) push("Profitable on assets", "pass", `ROA ${round(roa, 1)}% — FCF isn't a clean metric for a ${sectorLabel.toLowerCase()}, so ROA gauges quality`);
    else if (roa != null && roa >= 0.7) push("Profitable on assets", "partial", `ROA ${round(roa, 1)}% (FCF not applicable to a ${sectorLabel.toLowerCase()})`);
    else push("Profitable on assets", "partial", `ROA ${roa != null ? round(roa, 1) + "%" : "n/a"} (FCF not applicable to a ${sectorLabel.toLowerCase()})`);
  } else if (fcf != null && fcf > 0 && (fcfToNI == null || fcfToNI >= 0.8)) push("Strong free cash flow", "pass", `FCF $${round(fcf / 1e9, 1)}B${fcfToNI != null ? `, ${round(fcfToNI, 1)}x earnings (cash-backed)` : ""}${ownerEarnings != null ? `; owner earnings ~$${round(ownerEarnings / 1e9, 1)}B` : ""}`);
  else if (fcf != null && fcf > 0) push("Strong free cash flow", "partial", `FCF $${round(fcf / 1e9, 1)}B but below earnings`);
  else push("Strong free cash flow", "fail", fcf != null ? `FCF negative ($${round(fcf / 1e9, 1)}B)` : "Cash-flow data unavailable");

  // 5. Consistent earnings
  if (allProfitable && epsCagr != null && epsCagr >= 7) push("Consistent, growing earnings", "pass", `Profitable ${last5NI.length}/${last5NI.length} yrs, EPS +${round(epsCagr, 0)}%/yr`);
  else if (allProfitable) push("Consistent, growing earnings", "partial", `Profitable ${last5NI.length}/${last5NI.length} yrs${epsCagr != null ? `, EPS ${round(epsCagr, 0)}%/yr` : ""}`);
  else push("Consistent, growing earnings", "fail", "Earnings have been inconsistent");

  // 6. Margin of safety (valuation)
  if (marginOfSafety != null && marginOfSafety >= 20) push("Margin of safety (price)", "pass", `~${round(marginOfSafety, 0)}% below estimated fair value`);
  else if (marginOfSafety != null && marginOfSafety >= 0) push("Margin of safety (price)", "partial", `Near fair value (${round(marginOfSafety, 0)}% cushion)`);
  else if (marginOfSafety != null) push("Margin of safety (price)", "fail", `~${round(Math.abs(marginOfSafety), 0)}% above estimated fair value`);
  else push("Margin of safety (price)", "partial", "Valuation inputs limited");

  // ---- grade + verdict ----
  const passes = checks.filter((c) => c.status === "pass").length;
  const partials = checks.filter((c) => c.status === "partial").length;
  const qualityChecks = checks.slice(0, 5);
  const qualityPasses = qualityChecks.filter((c) => c.status === "pass").length;
  const qualityScore = qualityPasses + 0.5 * qualityChecks.filter((c) => c.status === "partial").length;

  const grade = passes >= 5 ? "A" : passes >= 4 ? "B" : passes + partials >= 4 ? "C" : passes + partials >= 2 ? "D" : "F";
  const undervalued = marginOfSafety != null && marginOfSafety >= 15;
  const fairlyValued = marginOfSafety != null && marginOfSafety >= -10 && marginOfSafety < 15;
  const highQuality = qualityScore >= 3.5;

  let valuation: Scorecard["valuation"];
  if (marginOfSafety == null) valuation = "unknown";
  else if (marginOfSafety >= 20) valuation = "undervalued";
  else if (marginOfSafety >= -10) valuation = "fairly valued";
  else valuation = "overvalued";

  let verdict: string;
  let stance: Scorecard["stance"];
  if (highQuality && undervalued) {
    stance = "buy-candidate";
    verdict = `A high-quality business trading below its estimated worth — the kind of "wonderful company at a fair price" Buffett looks for. Quality + a ~${round(marginOfSafety!, 0)}% margin of safety both line up.`;
  } else if (highQuality && fairlyValued) {
    stance = "watch";
    verdict = `A genuinely high-quality business, but priced near fair value — little margin of safety. A Buffett-style investor would keep it on the watchlist and wait for a pullback.`;
  } else if (highQuality && !undervalued) {
    stance = "wait-for-price";
    verdict = `Excellent business, but the market has it richly priced (trading above estimated fair value). Wonderful company, wrong price — Buffett would wait.`;
  } else if (!highQuality && undervalued) {
    stance = "value-trap-risk";
    verdict = `Optically cheap, but the business quality is mixed — watch for a value trap. Buffett prizes quality first; cheapness alone isn't enough.`;
  } else {
    stance = "pass";
    verdict = `Doesn't clear the Buffett quality bar right now. The numbers don't show the durable, cash-generative economics he insists on.`;
  }

  // Financial table (last up-to-6 years) for the UI.
  const years = [...new Set(revenue.map((r) => r.fy))].slice(-6);
  const pick = (series: Pt[], fy: number) => series.find((p) => p.fy === fy)?.val ?? null;
  const table: FinancialRow[] = years.map((fy) => ({
    year: fy,
    revenue: pick(revenue, fy),
    netIncome: pick(netIncome, fy),
    fcf: (() => {
      const o = pick(ocf, fy);
      const c = pick(capex, fy);
      return o != null ? o - (c ?? 0) : null;
    })(),
    eps: pick(epsSeries, fy),
  }));

  return {
    symbol: sym,
    name: ref.title,
    covered: true,
    fiscalYear: fyYear,
    price: round(price),
    grade,
    valuation,
    stance,
    verdict,
    marginOfSafety: round(marginOfSafety, 1),
    intrinsicLow: round(ivLow),
    intrinsicMid: round(ivMid),
    intrinsicHigh: round(ivHigh),
    valuationNote,
    intrinsicMethods: ivMethods.map((m) => ({ label: m.label, value: round(m.value)! })),
    metrics: {
      roe: round(roe, 1),
      roa: round(roa, 1),
      grossMargin: round(grossMargin, 1),
      opMargin: round(opMargin, 1),
      netMargin: round(netMargin, 1),
      debtToEquity: round(debtToEquity, 2),
      currentRatio: round(currentRatio, 2),
      fcf: round(fcf),
      fcfToNI: round(fcfToNI, 2),
      epsCagr: round(epsCagr, 1),
      revCagr: round(revCagr, 1),
      pe: round(pe, 1),
      pb: round(pb, 2),
      pfcf: round(pfcf, 1),
      eps: round(eps, 2),
      bvps: round(bvps, 2),
      sharesOut: shares || null,
      roic: round(roic, 1),
      ownerEarnings: round(ownerEarnings),
    },
    sector,
    sectorLabel,
    sicDesc,
    checks,
    table,
    qualityScore: round(qualityScore, 1),
    asOf: new Date().toISOString(),
    source: "SEC EDGAR (10-K filings)",
    disclaimer: DISCLAIMER,
  };
}

function notCovered(sym: string, reason: string): Scorecard {
  return {
    symbol: sym,
    name: sym,
    covered: false,
    reason,
    grade: "N/A",
    valuation: "unknown",
    stance: "pass",
    verdict: reason,
    asOf: new Date().toISOString(),
    source: "SEC EDGAR",
    disclaimer: DISCLAIMER,
    checks: [],
    table: [],
    metrics: {},
    intrinsicMethods: [],
  } as Scorecard;
}

// ---------------------------------------------------------------- screener
// Curated universe of quality, value-investor-relevant US large caps. The
// screener computes each scorecard (shared per-CIK cache) and ranks by value:
// undervalued, high-quality names first.
export const SCREENER_UNIVERSE = [
  "AAPL", "MSFT", "GOOGL", "JNJ", "PG", "KO", "PEP", "V", "MA", "UNH",
  "HD", "COST", "WMT", "JPM", "XOM", "CVX", "MCD", "ABBV", "MRK", "PFE",
  "CSCO", "TXN", "QCOM", "LOW", "NKE", "ADBE", "AMGN", "CAT", "DE", "HON",
];

export async function getScreener(): Promise<{ rows: ScreenerRow[]; asOf: string; source: string }> {
  return cached("screener:v1", 12 * 60 * 60_000, async () => {
    const universe = SCREENER_UNIVERSE;
    const rows: ScreenerRow[] = [];
    const concurrency = 4;
    for (let i = 0; i < universe.length; i += concurrency) {
      const batch = universe.slice(i, i + concurrency);
      const results = await Promise.allSettled(batch.map((t) => getScorecard(t)));
      for (let k = 0; k < results.length; k++) {
        const r = results[k];
        if (r.status !== "fulfilled" || !r.value.covered) continue;
        const s = r.value;
        rows.push({
          symbol: s.symbol,
          name: s.name,
          grade: s.grade,
          valuation: s.valuation,
          stance: s.stance,
          price: s.price ?? null,
          roe: s.metrics.roe ?? null,
          debtToEquity: s.metrics.debtToEquity ?? null,
          fcf: s.metrics.fcf ?? null,
          pe: s.metrics.pe ?? null,
          marginOfSafety: s.marginOfSafety ?? null,
          qualityScore: s.qualityScore ?? null,
        });
      }
    }
    // Rank by blended value score (quality + margin of safety).
    const score = (r: ScreenerRow) => (r.qualityScore ?? 0) * 10 + Math.max(-30, Math.min(60, r.marginOfSafety ?? -50));
    rows.sort((a, b) => score(b) - score(a));
    return { rows, asOf: new Date().toISOString(), source: "SEC EDGAR (10-K filings)" };
  });
}

// Compact text form for grounding the LLM in chat.
export function scorecardToContext(s: Scorecard): string {
  if (!s.covered) return `FUNDAMENTALS (${s.symbol}): ${s.reason}`;
  const m = s.metrics;
  const checks = s.checks.map((c) => `  [${c.status === "pass" ? "✓" : c.status === "partial" ? "~" : "✗"}] ${c.label}: ${c.detail}`).join("\n");
  return [
    `BUFFETT-STYLE FUNDAMENTALS (${s.name}, ${s.symbol}) — FY${s.fiscalYear}, source SEC EDGAR:`,
    `  Grade ${s.grade} | Quality ${s.qualityScore}/5 | Valuation: ${s.valuation}${s.marginOfSafety != null ? ` (margin of safety ${s.marginOfSafety}%)` : ""}`,
    `  Verdict: ${s.verdict}`,
    `  ROE ${m.roe}% | ROA ${m.roa}% | gross margin ${m.grossMargin}% | net margin ${m.netMargin}%`,
    `  Debt/equity ${m.debtToEquity} | current ratio ${m.currentRatio} | FCF $${m.fcf != null ? round(m.fcf / 1e9, 1) : "?"}B (${m.fcfToNI}x earnings)`,
    `  EPS growth ${m.epsCagr}%/yr | P/E ${m.pe} | P/B ${m.pb} | P/FCF ${m.pfcf}`,
    `  Intrinsic value est. ${s.intrinsicLow}–${s.intrinsicHigh} vs price ${s.price}`,
    `  Checklist:`,
    checks,
  ].join("\n");
}
