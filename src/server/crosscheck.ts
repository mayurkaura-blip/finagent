// Expert cross-checks: every valuation is compared with independent sources
// each time it is computed, and the outcome is logged weekly so drift between
// FinAgent and outside experts is visible over time.
//
//   1. World PE Ratio — current P/E, 10-yr average P/E, and its valuation call
//   2. Yahoo Finance — the recommended ETF's own trailing P/E
//   3. Prof. Damodaran (NYU) — implied equity risk premium vs our ERP input
//
// Data checks (P/E levels) can raise a warning that removes the buy-zone badge;
// opinion checks (valuation calls, ERP) are informational, because outside
// methods legitimately differ (e.g. World PE Ratio ignores interest rates).

import { ERP, getJson, type Quote, type SectorAnalysis, type SectorStore, type VerdictKey } from "./sectors";
import { EXPERT_REFS, wpeAverage, wpeLatest, type DamodaranErp, type WorldPe } from "./experts";

export interface XCheck {
  source: string;
  metric: string;
  ours: string;
  theirs: string;
  diff: number | null; // relative difference (ours ÷ theirs − 1) or pts for ERP
  status: "agree" | "minor" | "differs" | "info";
  note?: string;
}
export interface CrossCheck {
  status: "verified" | "minor-differences" | "review" | "unavailable";
  summary: string;
  checkedAt: string;
  checks: XCheck[];
  log: { week: string; status: CrossCheck["status"]; ourPE: number | null; theirPE: number | null; ourCall: string; theirCall: string | null }[];
}

const SCALE: Record<string, number> = { cheap: -2, undervalued: -1, fair: 0, overvalued: 1, expensive: 2 };
const OURS: Record<VerdictKey, number | null> = { "deep-value": -2, undervalued: -1, fair: 0, overvalued: 1, "very-overvalued": 2, unknown: null };
const pctDiff = (a: number, b: number) => a / b - 1;
const fmtPct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(0)}%`;
const isoWeek = (d = new Date()) => {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${String(Math.ceil(((t.getTime() - y0.getTime()) / 86_400_000 + 1) / 7)).padStart(2, "0")}`;
};

export function applyCrossCheck(a: SectorAnalysis, store: SectorStore, quotes: Map<string, Quote>): SectorAnalysis {
  const today = new Date().toISOString().slice(0, 10);
  if ((a as any).crossCheck?.checkedAt === today) return a;
  const checks: XCheck[] = [];
  const ref = EXPERT_REFS[a.id];
  const w = ref ? getJson<WorldPe>(store, `wpe:${ref.wpe}`) : null;
  const sameData = ref?.note.startsWith("same data");
  const sameIndex = ref?.note.startsWith("same");
  const tol = sameIndex ? [0.15, 0.3] : [0.25, 0.5]; // looser for comparable-but-different indexes
  // Different earnings definitions (e.g. REITs on FFO vs net income) make P/E gaps expected, not errors.
  const basisDiffers = !!ref?.note.includes("FFO");
  const grade = (d: number, t: number[]): XCheck["status"] => (basisDiffers ? "info" : Math.abs(d) <= t[0] ? "agree" : Math.abs(d) <= t[1] ? "minor" : "differs");

  if (w && a.current && !sameData) {
    const lw = wpeLatest(w);
    if (lw) {
      const d = pctDiff(a.current.pe, lw.pe);
      checks.push({
        source: `World PE Ratio${w.etf ? ` (${w.etf})` : ""}`, metric: "Current P/E", ours: a.current.pe.toFixed(1), theirs: lw.pe.toFixed(1), diff: d,
        status: grade(d, tol), note: ref!.note,
      });
    }
    const avg10 = wpeAverage(w, 10);
    if (avg10 && a.stats.medianPE) {
      // Compare like with like: both measures resist outlier years (our median of
      // year-end P/Es vs their outlier-trimmed average of monthly P/Es).
      const d = pctDiff(a.stats.medianPE, avg10);
      const derived = a.anchor?.source === "world-pe";
      checks.push({
        source: "World PE Ratio", metric: "10-yr typical P/E", ours: a.stats.medianPE.toFixed(1), theirs: avg10.toFixed(1), diff: d,
        status: derived ? "info" : grade(d, tol),
        note: derived
          ? `not independent: our anchor now uses this history (rescaled ×${a.anchor!.scale}); the company back-cast median was ${a.anchor!.bottomUpMedian}`
          : "ours = median of year-end P/Es (the anchor our valuation uses); theirs = average of monthly P/Es",
      });
    }
  }
  if (w?.label) {
    const o = OURS[a.verdictKey], t = SCALE[w.label.toLowerCase()];
    const gap = o != null && t != null ? Math.abs(o - t) : null;
    checks.push({
      source: "World PE Ratio", metric: "Valuation call", ours: a.verdict, theirs: w.label, diff: null,
      status: gap == null ? "info" : gap <= 1 ? "agree" : "minor",
      note: "their call compares P/E with its own history only; ours also normalizes earnings and adjusts for interest rates",
    });
  }
  // The recommended ETF's own trailing P/E (Yahoo Finance), when it tracks the same index.
  const etfPe = quotes.get(a.etf.symbol)?.pe;
  if (etfPe && etfPe > 3 && etfPe < 90 && a.current && (a.unit === "aggregate" || a.country === "IN" || a.country === "CN")) {
    const d = pctDiff(a.current.pe, etfPe);
    checks.push({
      source: `Yahoo Finance (${a.etf.symbol} holdings)`, metric: "Current P/E", ours: a.current.pe.toFixed(1), theirs: etfPe.toFixed(1), diff: d,
      status: grade(d, [0.15, 0.3]),
      note: basisDiffers ? "Yahoo uses net income; ours uses FFO for REITs, so a gap is expected" : "Yahoo averages the ETF's holdings; small gaps come from weighting and earnings timing",
    });
  }
  const erp = getJson<DamodaranErp>(store, "erp:damodaran");
  if (erp) {
    const d = ERP - erp.erp;
    checks.push({
      source: "Prof. Aswath Damodaran (NYU Stern)", metric: "Equity risk premium", ours: `${(ERP * 100).toFixed(2)}%`, theirs: `${(erp.erp * 100).toFixed(2)}% (${erp.asOf})`, diff: d,
      status: Math.abs(d) <= 0.0075 ? "agree" : Math.abs(d) <= 0.015 ? "minor" : "differs",
      note: "market-implied premium for the S&P 500; used here as the global benchmark for our discount rates",
    });
  }

  const data = checks.filter((c) => c.metric.includes("P/E"));
  const status: CrossCheck["status"] = !checks.length ? "unavailable"
    : data.some((c) => c.status === "differs") ? "review"
    : checks.some((c) => c.status === "minor" || c.status === "differs") ? "minor-differences" : "verified";
  const agreeing = checks.filter((c) => c.status === "agree").length;
  const summary = status === "unavailable" ? "No independent reference is available for this index yet."
    : status === "verified" ? `All ${checks.length} independent checks agree with FinAgent's numbers.`
    : status === "review" ? `Our P/E differs materially from an independent source — treat this valuation with extra caution until it is reconciled.`
    : `${agreeing} of ${checks.length} independent checks agree; the rest differ modestly (see notes).`;

  // Weekly verification log (52 weeks), so agreement is tracked over time.
  const key = `xlog:${a.country ?? "US"}:${a.id}`;
  const log = getJson<CrossCheck["log"]>(store, key) ?? [];
  const week = isoWeek();
  const ourPE = a.current?.pe ?? null;
  const theirPE = w ? wpeLatest(w)?.pe ?? null : null;
  const entry = { week, status, ourPE, theirPE: theirPE != null ? Math.round(theirPE * 10) / 10 : null, ourCall: a.verdict, theirCall: w?.label ?? null };
  if (log[log.length - 1]?.week !== week) {
    log.push(entry);
    store.set(key, JSON.stringify(log.slice(-52)));
  } else {
    log[log.length - 1] = entry;
  }

  (a as any).crossCheck = { status, summary, checkedAt: today, checks, log: log.slice(-12) } satisfies CrossCheck;
  if (status === "review" && !a.flags.some((f) => f.text.startsWith("Independent cross-check"))) {
    const worst = data.find((c) => c.status === "differs")!;
    a.flags.unshift({ level: "warn", text: `Independent cross-check: our ${worst.metric.toLowerCase()} (${worst.ours}) differs ${fmtPct(worst.diff ?? 0)} from ${worst.source} (${worst.theirs}). Verify before acting.` });
    a.buyZone = false;
  }
  return a;
}
