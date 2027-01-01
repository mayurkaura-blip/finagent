// All-in-one "ETF portfolio" funds (XEQT, VEQT, VGRO, XGRO): valued by
// looking through to their underlying index ETFs. Each underlying fund maps to
// a market FinAgent already values (US S&P 500, Canada, developed Europe &
// Pacific, emerging markets); the fund's price-to-value is the value-weighted
// combination. Bond sleeves aren't valued on earnings — they're shown by yield.

import { yahooAuthed } from "./earnings";
import { DISCLAIMER } from "./types";
import type { Quote, SectorAnalysis, SectorSummary, VerdictKey } from "./sectors";

export interface FundDef { symbol: string; id: string; name: string; provider: string; mix: string; blurb: string }
export const FUNDS: FundDef[] = [
  { symbol: "XEQT.TO", id: "XEQT", name: "iShares Core Equity ETF Portfolio", provider: "BlackRock iShares · TSX", mix: "100% stocks", blurb: "One-ticket global equity portfolio: US, Canada, developed international and emerging markets." },
  { symbol: "VEQT.TO", id: "VEQT", name: "Vanguard All-Equity ETF Portfolio", provider: "Vanguard · TSX", mix: "100% stocks", blurb: "Vanguard's one-ticket global equity portfolio with a larger Canadian weight." },
  { symbol: "VGRO.TO", id: "VGRO", name: "Vanguard Growth ETF Portfolio", provider: "Vanguard · TSX", mix: "≈80% stocks / 20% bonds", blurb: "Global stocks with a 20% bond cushion, rebalanced automatically." },
  { symbol: "XGRO.TO", id: "XGRO", name: "iShares Core Growth ETF Portfolio", provider: "BlackRock iShares · TSX", mix: "≈80% stocks / 20% bonds", blurb: "iShares' 80/20 one-ticket portfolio." },
];
// Canadian-listed bond funds that appear inside these portfolios (for live yields).
export const FUND_BOND_ETFS = ["VAB.TO", "VBG.TO", "VBU.TO", "XBB.TO", "XSB.TO", "XUSB.TO", "XGGB.TO", "XSH.TO"];

type Ref = [country: string, id: string, weight: number];
const US: Ref[] = [["US", "SPY", 1]];
const CA: Ref[] = [["CA", "CAMSCI", 1]];
const DEVX: Ref[] = [["WD", "EUROPE", 0.65], ["WD", "PACIFIC", 0.35]]; // EAFE ≈ 65% Europe / 35% Pacific
const EM: Ref[] = [["WD", "EMERGING", 1]];
const SLEEVES: Record<string, { sleeve: string; refs: Ref[]; mapsTo: string }> = {};
for (const s of ["XTOT.TO", "ITOT", "VUN.TO", "XUS.TO", "VFV.TO", "XUU.TO", "IVV", "VTI", "XUSF.TO"]) SLEEVES[s] = { sleeve: "US stocks", refs: US, mapsTo: "S&P 500 (proxy for the total US market)" };
for (const s of ["XIC.TO", "VCN.TO", "XIU.TO", "ZCN.TO"]) SLEEVES[s] = { sleeve: "Canadian stocks", refs: CA, mapsTo: "MSCI Canada" };
for (const s of ["XEF.TO", "VIU.TO", "IEFA", "VEA", "ZEA.TO"]) SLEEVES[s] = { sleeve: "Developed ex-North America", refs: DEVX, mapsTo: "65% Developed Europe + 35% Developed Pacific" };
for (const s of ["XEC.TO", "VEE.TO", "IEMG", "VWO", "ZEM.TO"]) SLEEVES[s] = { sleeve: "Emerging markets", refs: EM, mapsTo: "Emerging Markets" };

export interface FundHoldings {
  asOf: string; currency: string; er: number | null;
  stock: number | null; bond: number | null; cash: number | null;
  holdings: { symbol: string; name: string; weight: number }[];
}

export async function fetchFundHoldings(symbol: string): Promise<FundHoldings> {
  const j = await yahooAuthed(`/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=topHoldings,fundProfile,price`);
  const x = j?.quoteSummary?.result?.[0];
  const th = x?.topHoldings;
  const holdings = (th?.holdings ?? []).map((h: any) => ({ symbol: String(h.symbol ?? ""), name: String(h.holdingName ?? h.symbol ?? ""), weight: Number(h.holdingPercent?.raw ?? 0) })).filter((h: any) => h.symbol && h.weight > 0);
  if (!holdings.length) throw new Error("no holdings");
  return {
    asOf: new Date().toISOString().slice(0, 10), currency: x?.price?.currency ?? "CAD",
    er: x?.fundProfile?.feesExpensesInvestment?.annualReportExpenseRatio?.raw ?? null,
    stock: th?.stockPosition?.raw ?? null, bond: th?.bondPosition?.raw ?? null, cash: th?.cashPosition?.raw ?? null,
    holdings,
  };
}

export interface FundAnalysis {
  kind: "fund";
  id: string; symbol: string; name: string; provider: string; mix: string; blurb: string;
  currency: string; price: number | null; expenseRatio: number | null; aum: number | null;
  stockWeight: number; bondWeight: number; cashWeight: number;
  components: { symbol: string; name: string; weight: number; sleeve: string; mapsTo: string; pe: number | null; pv: number | null; verdict: string; verdictKey: VerdictKey; yield?: number | null }[];
  lookThrough: { pe: number | null; equityPV: number | null; fundPV: number | null; verdict: string; verdictKey: VerdictKey; discount: number | null; fairPrice: number | null; coverage: number };
  bonds: { weight: number; yield: number | null };
  reasons: string[];
  flags: { level: "warn" | "info"; text: string }[];
  holdingsAsOf: string;
  disclaimer: string;
}

const verdictOf = (pv: number | null): { key: VerdictKey; label: string } => {
  const key: VerdictKey = pv == null ? "unknown" : pv < 0.7 ? "deep-value" : pv < 0.9 ? "undervalued" : pv <= 1.1 ? "fair" : pv <= 1.3 ? "overvalued" : "very-overvalued";
  return { key, label: { "deep-value": "Deep value", undervalued: "Undervalued", fair: "Fairly valued", overvalued: "Overvalued", "very-overvalued": "Significantly overvalued", unknown: "Not enough data" }[key] };
};
const pct = (x: number | null | undefined, d = 0) => (x == null ? "n/a" : `${(x * 100).toFixed(d)}%`);
const isBond = (h: { symbol: string; name: string }) => /bond|\bbd\b|aggregate|aggt|fixed income|treasury|universe/i.test(h.name) || FUND_BOND_ETFS.includes(h.symbol.replace(/\.NE$/, ".TO"));

export function analyzeFunds(
  holdingsBy: (symbol: string) => FundHoldings | null,
  byCountry: Record<string, Map<string, SectorAnalysis> | null>,
  quotes: Map<string, Quote>,
): Map<string, FundAnalysis> {
  const out = new Map<string, FundAnalysis>();
  const get = (c: string, id: string) => byCountry[c]?.get(id) ?? null;
  for (const f of FUNDS) {
    const fh = holdingsBy(f.symbol);
    if (!fh) continue;
    const q = quotes.get(f.symbol);
    const components: FundAnalysis["components"] = [];
    let eqW = 0, eqCovered = 0, invPV = 0, invPE = 0, peW = 0, bondW = 0, bondYieldW = 0, bondYieldSum = 0;
    for (const h of fh.holdings) {
      const s = SLEEVES[h.symbol];
      if (s) {
        // Value-weighted (harmonic) combination of the reference markets.
        let refInv = 0, refPEInv = 0, refOk = true;
        for (const [c, id, w] of s.refs) {
          const a = get(c, id);
          if (!a?.priceToValue || !a.current?.pe) { refOk = false; break; }
          refInv += w / a.priceToValue;
          refPEInv += w / a.current.pe;
        }
        const pv = refOk ? 1 / refInv : null, pe = refOk ? 1 / refPEInv : null;
        const v = verdictOf(pv);
        components.push({ symbol: h.symbol, name: h.name, weight: h.weight, sleeve: s.sleeve, mapsTo: s.mapsTo, pe: pe != null ? Math.round(pe * 10) / 10 : null, pv: pv != null ? Math.round(pv * 1000) / 1000 : null, verdict: v.label, verdictKey: v.key });
        eqW += h.weight;
        if (pv != null && pe != null) { eqCovered += h.weight; invPV += h.weight / pv; invPE += h.weight / pe; peW += h.weight; }
      } else if (isBond(h)) {
        const y = quotes.get(h.symbol.replace(/\.NE$/, ".TO"))?.dy ?? null;
        components.push({ symbol: h.symbol, name: h.name, weight: h.weight, sleeve: "Bonds", mapsTo: "not valued on earnings", pe: null, pv: null, verdict: "—", verdictKey: "unknown", yield: y });
        bondW += h.weight;
        if (y != null) { bondYieldW += h.weight; bondYieldSum += h.weight * y; }
      } else {
        components.push({ symbol: h.symbol, name: h.name, weight: h.weight, sleeve: "Other", mapsTo: "no mapping", pe: null, pv: null, verdict: "—", verdictKey: "unknown" });
        eqW += h.weight;
      }
    }
    const equityPV = eqCovered > 0 ? eqCovered / invPV : null;
    // Bonds count as fairly priced (price = value) in the whole-fund figure.
    const fundPV = equityPV != null ? (eqCovered + bondW) / (invPV + bondW) : null;
    const lookPE = peW > 0 ? peW / invPE : null;
    const v = verdictOf(fundPV);
    const bondYield = bondYieldW > 0 ? bondYieldSum / bondYieldW : null;
    const price = q?.price ?? null;
    const er = q?.er ?? (fh.er != null ? fh.er * 100 : null);
    const coverage = eqW > 0 ? eqCovered / eqW : 0;

    const reasons: string[] = [];
    if (fundPV != null) reasons.push(`Looking through to its holdings, ${f.id} pays about ${fundPV.toFixed(2)} per 1 of estimated value — ${fundPV < 1 ? `a ${pct(1 - fundPV)} discount` : `a ${pct(fundPV - 1)} premium`}${bondW > 0.02 && equityPV != null ? ` (stock sleeve ${equityPV.toFixed(2)}; bonds counted at fair value)` : ""}.`);
    const bySleeve = new Map<string, { w: number; pv: number | null }>();
    for (const c of components) { const b = bySleeve.get(c.sleeve) ?? { w: 0, pv: c.pv }; b.w += c.weight; bySleeve.set(c.sleeve, b); }
    reasons.push(`Mix: ${[...bySleeve.entries()].sort((a, b) => b[1].w - a[1].w).map(([s, b]) => `${s} ${pct(b.w)}${b.pv != null ? ` (${b.pv.toFixed(2)})` : ""}`).join(", ")}.`);
    const us = bySleeve.get("US stocks");
    if (us && us.pv != null && us.pv > 1.1) reasons.push(`The US sleeve drives most of the premium — the S&P 500 is expensive versus its history and today's bond yields; the non-US sleeves are cheaper.`);
    if (lookPE != null) reasons.push(`Look-through P/E ≈ ${lookPE.toFixed(1)} (value-weighted across the underlying markets).`);
    if (bondW > 0.02) reasons.push(`The ${pct(bondW)} bond sleeve${bondYield != null ? ` yields about ${pct(bondYield, 1)}` : ""} and cushions drawdowns; it isn't valued on earnings.`);
    if (er != null) reasons.push(`All-in fee ${er.toFixed(2)}%/yr for automatic global diversification and rebalancing — cheap for a one-ticket portfolio, though building it from the underlying ETFs can be a few basis points cheaper.`);

    const flags: FundAnalysis["flags"] = [
      { level: "info", text: "Valuation is look-through: each underlying fund is valued with FinAgent's index engine (US sleeve via the S&P 500, developed ex-North America via a 65/35 Europe/Pacific blend)." },
      { level: "info", text: "Canadian-listed in CAD with no currency hedging on the equity sleeves — the fair-price figure is a ratio, so it applies in any currency." },
    ];
    if (coverage < 0.9) flags.unshift({ level: "warn", text: `Only ${pct(coverage)} of the stock sleeve could be mapped to a valuation — treat the verdict as partial.` });

    out.set(f.id, {
      kind: "fund", id: f.id, symbol: f.symbol, name: f.name, provider: f.provider, mix: f.mix, blurb: f.blurb,
      currency: fh.currency, price, expenseRatio: er, aum: q?.aum ?? null,
      stockWeight: fh.stock ?? eqW, bondWeight: fh.bond ?? bondW, cashWeight: fh.cash ?? 0,
      components,
      lookThrough: {
        pe: lookPE != null ? Math.round(lookPE * 10) / 10 : null,
        equityPV: equityPV != null ? Math.round(equityPV * 1000) / 1000 : null,
        fundPV: fundPV != null ? Math.round(fundPV * 1000) / 1000 : null,
        verdict: v.label, verdictKey: v.key,
        discount: fundPV != null ? Math.round((1 - fundPV) * 1000) / 1000 : null,
        fairPrice: fundPV && price ? Math.round((price / fundPV) * 100) / 100 : null,
        coverage: Math.round(coverage * 100) / 100,
      },
      bonds: { weight: bondW, yield: bondYield },
      reasons, flags, holdingsAsOf: fh.asOf, disclaimer: DISCLAIMER,
    });
  }
  return out;
}

export const fundSummary = (a: FundAnalysis): SectorSummary => ({
  id: a.id, name: `${a.id} — ${a.name.replace(/ ETF Portfolio$/, "")}`, kind: "fund", country: "WD", etf: a.symbol, etfPrice: a.price, expenseRatio: a.expenseRatio,
  pe: a.lookThrough.pe, medianPE: null, priceToValue: a.lookThrough.fundPV, centsPerDollar: a.lookThrough.fundPV != null ? Math.round(a.lookThrough.fundPV * 100) : null,
  discount: a.lookThrough.discount, verdict: a.lookThrough.verdict, verdictKey: a.lookThrough.verdictKey, grade: "—", trendGrowth: null,
  confidence: a.lookThrough.coverage >= 0.9 ? "medium" : "low", buyZone: false, flags: a.flags.filter((f) => f.level === "warn").length,
  caveat: `${a.mix}; look-through valuation of ${a.components.length} underlying funds`,
});

export function fundToContext(a: FundAnalysis): string {
  return [
    `ALL-IN-ONE ETF — ${a.id} (${a.name}, ${a.provider}, ${a.mix}): ${a.lookThrough.verdict}, paying ${a.lookThrough.fundPV?.toFixed(2) ?? "n/a"} per 1 of look-through fair value (stock sleeve ${a.lookThrough.equityPV?.toFixed(2) ?? "n/a"}); fee ${a.expenseRatio?.toFixed(2) ?? "n/a"}%; price ${a.price ?? "n/a"} ${a.currency}, fair-value equivalent ${a.lookThrough.fairPrice ?? "n/a"}.`,
    `  Components: ${a.components.map((c) => `${c.symbol} ${pct(c.weight, 1)} [${c.sleeve}${c.pv != null ? `, ${c.pv.toFixed(2)} → ${c.verdict}` : c.yield != null ? `, yield ${pct(c.yield, 1)}` : ""}]`).join("; ")}.`,
    `  ${a.reasons.join(" ")}`,
  ].join("\n");
}
