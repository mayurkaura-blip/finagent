// Clean Picks compliance engine.
// Screens companies on two independent pillars:
//
//   1. Business activity — excluded if primary revenue comes from restricted
//      industries (identified by SEC SIC code): conventional lending/banking,
//      insurance underwriting, alcohol, tobacco, gambling, or hard-defense.
//      These are purely financial/regulatory exclusions, not lifestyle judgements.
//
//   2. Balance-sheet purity — three quantitative ratio tests widely used by
//      ethically-screened investment products:
//        a. Debt/Assets  < 33 %  (low financial leverage)
//        b. (Cash + ST Investments)/Assets < 33 %  (not primarily holding
//           interest-bearing financial instruments)
//        c. Accounts-Receivable/Assets < 45 %  (revenue is real, not deferred)
//
// All inputs come from SEC EDGAR 10-K filings (same free, keyless source as
// the Buffett scorecard). Results are cached 12 h.

import { resolveCIK } from "./fundamentals";
import type { CleanCheck, CleanResult, CleanScreenerRow } from "./types";

const SEC_UA = "FinAgent research (mayurkaura@cloudflare.com)";

// ---------------------------------------------------------------- cache
interface Entry<T> { v: T; exp: number }
const cache = new Map<string, Entry<unknown>>();
function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.v as T);
  return fn().then(v => { cache.set(key, { v, exp: Date.now() + ttl }); return v; });
}

async function secJson(url: string): Promise<any> {
  const r = await fetch(url, { headers: { "User-Agent": SEC_UA, Accept: "application/json" } });
  if (!r.ok) throw new Error(`SEC ${r.status} ${url}`);
  return r.json();
}

// ---------------------------------------------------------------- restricted industries
// Ranges are inclusive [lo, hi].  Single codes are exact matches.
const RESTRICTED_RANGES: [number, number][] = [
  [6020, 6036],  // Commercial banking (deposit-taking + lending)
  [6099, 6099],  // Functions related to depository banking
  [6141, 6163],  // Consumer lending, mortgage bankers, loan brokers
  [6300, 6411],  // Insurance carriers and agents
  [2080, 2085],  // Beverages — malt liquors, wine, distilled spirits (NOT 2086 = soft drinks)
  [5180, 5181],  // Beer, wine & spirits wholesale
  [2100, 2141],  // Tobacco products manufacturing
  [3760, 3769],  // Guided missiles, space vehicles, defense propulsion
  [3812, 3812],  // Defense electronics, search/detection systems (primary defense)
];
const RESTRICTED_CODES = new Set([
  5813,  // Drinking places (bars)
  5194,  // Tobacco and tobacco products wholesale
  7993,  // Video lottery terminals / gaming machines
  7995,  // Betting information services, gambling
  3795,  // Tanks and military vehicles
]);

function isRestricted(sic: number): { restricted: boolean; reason: string } {
  if (RESTRICTED_CODES.has(sic)) return { restricted: true, reason: `SIC ${sic} — restricted industry` };
  for (const [lo, hi] of RESTRICTED_RANGES) {
    if (sic >= lo && sic <= hi) return { restricted: true, reason: `SIC ${sic} — restricted industry (${lo}-${hi})` };
  }
  return { restricted: false, reason: "" };
}

// ---------------------------------------------------------------- EDGAR helpers
type Pt = { val: number; end: string; filed: string };

function latestFY(facts: any, concepts: string[], unit = "USD"): number | null {
  const gaap = facts?.facts?.["us-gaap"] ?? {};
  for (const c of concepts) {
    const series: any[] = gaap[c]?.units?.[unit];
    if (!Array.isArray(series) || !series.length) continue;
    const annual = series.filter((x: any) => x.form === "10-K");
    if (!annual.length) continue;
    // Dedupe by period-end, latest filed wins
    const byEnd = new Map<string, Pt>();
    for (const x of annual) {
      const prev = byEnd.get(x.end);
      if (!prev || Date.parse(x.filed) > Date.parse(prev.filed)) {
        byEnd.set(x.end, { val: x.val, end: x.end, filed: x.filed });
      }
    }
    const pts = [...byEnd.values()].sort((a, b) => Date.parse(a.end) - Date.parse(b.end));
    if (pts.length) return pts[pts.length - 1].val;
  }
  return null;
}

// ---------------------------------------------------------------- main
export async function getCleanResult(ticker: string): Promise<CleanResult> {
  const sym = ticker.trim().toUpperCase();
  return cached(`clean:${sym}`, 12 * 60 * 60_000, () => buildCleanResult(sym));
}

async function buildCleanResult(sym: string): Promise<CleanResult> {
  const ref = await resolveCIK(sym);
  if (!ref) {
    return notCovered(sym, "No SEC filing found — Clean Picks covers US-listed stocks only (not ETFs, crypto, or foreign issuers).");
  }

  // Fetch SIC + companyfacts in parallel
  const [sub, facts] = await Promise.all([
    cached(`sub:${ref.cik}`, 7 * 24 * 60 * 60_000, () =>
      secJson(`https://data.sec.gov/submissions/CIK${ref.cik}.json`)),
    cached(`facts:clean:${ref.cik}`, 12 * 60 * 60_000, () =>
      secJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${ref.cik}.json`)),
  ]);

  const sic = Number(sub?.sic) || 0;
  const sicDesc = sub?.sicDescription || "";
  const checks: CleanCheck[] = [];

  // ---- Check 1: Business activity ----
  const { restricted, reason } = isRestricted(sic);
  if (restricted) {
    checks.push({ id: "business", label: "Business activity", status: "fail",
      detail: `${reason}: ${sicDesc}` });
    return { symbol: sym, name: ref.title, covered: true, compliant: false, purityScore: 0,
      checks, disqualifiers: [checks[0].detail], asOf: new Date().toISOString(),
      source: "SEC EDGAR (10-K + SIC)" };
  }
  checks.push({ id: "business", label: "Business activity", status: "pass",
    detail: `SIC ${sic} — ${sicDesc || "not in any restricted category"}` });

  // ---- Fetch financial ratios ----
  const assets  = latestFY(facts, ["Assets"]);
  const ltDebt  = latestFY(facts, ["LongTermDebtNoncurrent", "LongTermDebt"]);
  const cash    = latestFY(facts, [
    "CashAndCashEquivalentsAtCarryingValue",
    "CashCashEquivalentsAndShortTermInvestments",
    "Cash",
  ]);
  const stInv   = latestFY(facts, [
    "ShortTermInvestments",
    "AvailableForSaleSecuritiesCurrent",
    "MarketableSecuritiesCurrent",
  ]);
  const ar      = latestFY(facts, [
    "AccountsReceivableNetCurrent",
    "ReceivablesNetCurrent",
    "AccountsAndOtherReceivablesNetCurrent",
  ]);

  const pct = (n: number | null, d: number | null) =>
    n != null && d != null && d > 0 ? (n / d) * 100 : null;

  // ---- Check 2: Debt/Assets < 33 % ----
  const debtRatio = pct(ltDebt, assets);
  if (debtRatio == null) {
    checks.push({ id: "debt", label: "Low debt (debt/assets < 33 %)", status: "partial",
      detail: "Debt or assets data not available in 10-K filings" });
  } else if (debtRatio < 33) {
    checks.push({ id: "debt", label: "Low debt (debt/assets < 33 %)", status: "pass",
      detail: `Debt/assets ${debtRatio.toFixed(1)} % — well below the 33 % ceiling` });
  } else {
    checks.push({ id: "debt", label: "Low debt (debt/assets < 33 %)", status: "fail",
      detail: `Debt/assets ${debtRatio.toFixed(1)} % — exceeds 33 % ceiling` });
  }

  // ---- Check 3: (Cash + ST Investments)/Assets < 33 % ----
  const liquidAmt = (cash ?? 0) + (stInv ?? 0);
  const liquidRatio = pct(liquidAmt, assets);
  if (liquidRatio == null || (cash == null && stInv == null)) {
    checks.push({ id: "liquid", label: "Interest-bearing assets < 33 %", status: "partial",
      detail: "Cash/securities data not available in 10-K filings" });
  } else if (liquidRatio < 33) {
    checks.push({ id: "liquid", label: "Interest-bearing assets < 33 %", status: "pass",
      detail: `Liquid/assets ${liquidRatio.toFixed(1)} % — below 33 % ceiling` });
  } else {
    checks.push({ id: "liquid", label: "Interest-bearing assets < 33 %", status: "fail",
      detail: `Liquid/assets ${liquidRatio.toFixed(1)} % — exceeds 33 % ceiling` });
  }

  // ---- Check 4: AR/Assets < 45 % ----
  const arRatio = pct(ar, assets);
  if (arRatio == null) {
    checks.push({ id: "receivables", label: "Trade receivables < 45 %", status: "partial",
      detail: "Accounts-receivable data not available in 10-K filings" });
  } else if (arRatio < 45) {
    checks.push({ id: "receivables", label: "Trade receivables < 45 %", status: "pass",
      detail: `AR/assets ${arRatio.toFixed(1)} % — below 45 % ceiling` });
  } else {
    checks.push({ id: "receivables", label: "Trade receivables < 45 %", status: "fail",
      detail: `AR/assets ${arRatio.toFixed(1)} % — exceeds 45 % ceiling` });
  }

  const disqualifiers = checks.filter(c => c.status === "fail").map(c => c.detail);
  const passes = checks.filter(c => c.status === "pass").length;
  const partials = checks.filter(c => c.status === "partial").length;
  // Score: business pass = 40 pts; each of 3 financial checks = 20 pts
  const purityScore = Math.round(
    (checks[0].status === "pass" ? 40 : 0) +
    (checks[1].status === "pass" ? 20 : checks[1].status === "partial" ? 10 : 0) +
    (checks[2].status === "pass" ? 20 : checks[2].status === "partial" ? 10 : 0) +
    (checks[3].status === "pass" ? 20 : checks[3].status === "partial" ? 10 : 0)
  );
  const compliant = disqualifiers.length === 0 && passes + partials === 4;

  return { symbol: sym, name: ref.title, covered: true, compliant, purityScore,
    checks, disqualifiers, asOf: new Date().toISOString(),
    source: "SEC EDGAR (10-K filings)" };
}

function notCovered(sym: string, reason: string): CleanResult {
  return { symbol: sym, name: sym, covered: false, compliant: false, purityScore: 0,
    checks: [], disqualifiers: [reason], asOf: new Date().toISOString(),
    source: "SEC EDGAR", reason };
}

// ---------------------------------------------------------------- screener
// Applies clean screens on the full SCREENER_UNIVERSE, returning only compliant
// companies ranked by quality score (same quality logic as Value Picks so the
// two tabs are directly comparable).
import { SCREENER_UNIVERSE, getScorecard } from "./fundamentals";

export async function getCleanScreener(): Promise<{ rows: CleanScreenerRow[]; asOf: string; source: string }> {
  return cached("clean-screener:v1", 12 * 60 * 60_000, async () => {
    const rows: CleanScreenerRow[] = [];
    const concurrency = 3;
    for (let i = 0; i < SCREENER_UNIVERSE.length; i += concurrency) {
      const batch = SCREENER_UNIVERSE.slice(i, i + concurrency);
      const results = await Promise.allSettled(batch.map(async t => {
        const [clean, scorecard] = await Promise.allSettled([getCleanResult(t), getScorecard(t)]);
        return { ticker: t, clean, scorecard };
      }));
      for (const r of results) {
        if (r.status !== "fulfilled") continue;
        const { clean, scorecard } = r.value;
        if (clean.status !== "fulfilled" || !clean.value.compliant) continue;
        const c = clean.value;
        const s = scorecard.status === "fulfilled" ? scorecard.value : null;
        rows.push({
          symbol: c.symbol,
          name: c.name,
          purityScore: c.purityScore,
          grade: s?.grade ?? "?",
          valuation: s?.valuation ?? "unknown",
          stance: s?.stance ?? "pass",
          price: s?.price ?? null,
          roe: s?.metrics.roe ?? null,
          debtToEquity: s?.metrics.debtToEquity ?? null,
          fcf: s?.metrics.fcf ?? null,
          pe: s?.metrics.pe ?? null,
          marginOfSafety: s?.marginOfSafety ?? null,
          qualityScore: s?.qualityScore ?? null,
        });
      }
    }
    // Sort: undervalued + high quality first
    const score = (r: CleanScreenerRow) =>
      (r.qualityScore ?? 0) * 10 + Math.max(-30, Math.min(60, r.marginOfSafety ?? -50));
    rows.sort((a, b) => score(b) - score(a));
    return { rows, asOf: new Date().toISOString(), source: "SEC EDGAR (10-K filings)" };
  });
}
