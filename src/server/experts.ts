// Independent reference data used to cross-check FinAgent's own valuations —
// and, for markets with no official P/E history, as the history source:
//   • World PE Ratio (worldperatio.com): monthly trailing P/E series since 1995
//     for US indexes/sectors and MSCI country markets (via their iShares ETF),
//     plus its own valuation call (P/E vs its 1-σ / 2-σ historical bands).
//   • Prof. Aswath Damodaran (NYU Stern): the monthly implied equity risk
//     premium for the S&P 500 — the market-implied version of our ERP input.

export interface WorldPe {
  path: string;
  etf: string | null;
  label: string | null; // Cheap | Undervalued | Fair | Overvalued | Expensive
  series: [number, number][]; // [year*12 + monthIndex, P/E], ascending
  asOf: string;
}

export interface ExpertRef {
  wpe: string; // worldperatio path
  note: string; // how the reference relates to our index
}

// Which World PE Ratio page is the closest independent reference for each of
// our indexes. Country pages use MSCI country indexes (via iShares ETFs), so
// they are comparable but not identical to the local benchmark.
export const EXPERT_REFS: Record<string, ExpertRef> = {
  SPY: { wpe: "index/sp-500", note: "same index (S&P 500)" },
  DIA: { wpe: "index/dow-jones", note: "same index (Dow Jones)" },
  XLK: { wpe: "sector/sp-500-information-technology", note: "same sector (S&P 500 IT)" },
  XLF: { wpe: "sector/sp-500-financials", note: "same sector (S&P 500 Financials)" },
  XLV: { wpe: "sector/sp-500-health-care", note: "same sector (S&P 500 Health Care)" },
  XLE: { wpe: "sector/sp-500-energy", note: "same sector (S&P 500 Energy)" },
  XLI: { wpe: "sector/sp-500-industrials", note: "same sector (S&P 500 Industrials)" },
  XLY: { wpe: "sector/sp-500-consumer-discretionary", note: "same sector (S&P 500 Consumer Discretionary)" },
  XLP: { wpe: "sector/sp-500-consumer-staples", note: "same sector (S&P 500 Consumer Staples)" },
  XLU: { wpe: "sector/sp-500-utilities", note: "same sector (S&P 500 Utilities)" },
  XLB: { wpe: "sector/sp-500-materials", note: "same sector (S&P 500 Materials)" },
  XLRE: { wpe: "sector/sp-500-real-estate", note: "same sector (S&P 500 Real Estate; ours uses FFO, theirs net income)" },
  XLC: { wpe: "sector/sp-500-communication-services", note: "same sector (S&P 500 Communication Services)" },
  NIFTY50: { wpe: "area/india", note: "MSCI India (INDA) — similar large-cap universe to the Nifty 50" },
  CSI300: { wpe: "area/china", note: "China large caps listed in Hong Kong (FXI) — a different share class from the A-share CSI 300" },
  N225: { wpe: "area/japan", note: "MSCI Japan (EWJ) — broader and market-cap weighted, unlike the price-weighted Nikkei" },
  KOSPI200: { wpe: "area/south-korea", note: "MSCI Korea (EWY) — similar large-cap universe to the KOSPI 200" },
  HKMSCI: { wpe: "area/hong-kong", note: "same data (MSCI Hong Kong via EWH)" },
  TWMSCI: { wpe: "area/taiwan", note: "same data (MSCI Taiwan via EWT)" },
  CAMSCI: { wpe: "area/canada", note: "same data (MSCI Canada via EWC)" },
  AUMSCI: { wpe: "area/australia", note: "same data (MSCI Australia via EWA)" },
  WORLD: { wpe: "area/all-world", note: "same data (FTSE All-World via VT)" },
  EUROPE: { wpe: "area/europe", note: "same data (FTSE Developed Europe via VGK)" },
  PACIFIC: { wpe: "area/pacific", note: "same data (FTSE Developed Asia Pacific via VPL)" },
  EMERGING: { wpe: "area/emerging-markets", note: "same data (MSCI Emerging Markets via EEM)" },
  LATAM: { wpe: "area/latin-america", note: "same data (FTSE Latin America via FLLA)" },
  UK: { wpe: "area/united-kingdom", note: "same data (MSCI United Kingdom via EWU)" },
  GERMANY: { wpe: "area/germany", note: "same data (MSCI Germany via EWG)" },
  FRANCE: { wpe: "area/france", note: "same data (MSCI France via EWQ)" },
  SWITZERLAND: { wpe: "area/switzerland", note: "same data (MSCI Switzerland via EWL)" },
};

export const WPE_PATHS = [...new Set(Object.values(EXPERT_REFS).map((r) => r.wpe))];

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

export async function fetchWorldPe(path: string): Promise<WorldPe> {
  const r = await fetch(`https://worldperatio.com/${path}/`, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`World PE Ratio ${path} ${r.status}`);
  const html = await r.text();
  const block = html.match(/detailPE_data\s*=\s*\[([\s\S]*?)\];/)?.[1] ?? "";
  const series: [number, number][] = [];
  for (const m of block.matchAll(/Date\.UTC\((\d{4}),\s*(\d{1,2}),\s*\d{1,2}\),\s*([\d.]+)/g)) {
    const pe = Number(m[3]);
    if (isFinite(pe) && pe > 0) series.push([Number(m[1]) * 12 + Number(m[2]), pe]);
  }
  if (series.length < 24) throw new Error(`World PE Ratio ${path}: no P/E series`);
  const text = html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const label = text.match(/current P\/E can be considered (Cheap|Undervalued|Fair|Overvalued|Expensive)/i)?.[1] ?? null;
  const etf = text.match(/calculated on the ([A-Z]{2,5}) Etf/)?.[1] ?? null;
  return { path, etf, label, series, asOf: new Date().toISOString() };
}

// Data-glitch filter. A broad index's trailing P/E almost never moves >25% in a
// month, so a point that jumps that far from both neighbours (or, for the latest
// point, from the previous month) is a bad reading — e.g. Dec-2026 EM 14.4 → 4.2,
// Latin America 10.4 → 0.4. Rejected points are reported, never silently used.
const JUMP = 0.25;
const cleaned = new WeakMap<WorldPe, { series: [number, number][]; rejected: [number, number][] }>();
export function wpeClean(w: WorldPe): { series: [number, number][]; rejected: [number, number][] } {
  const hit = cleaned.get(w);
  if (hit) return hit;
  const src = w.series, keep: [number, number][] = [], rejected: [number, number][] = [];
  const far = (a: number, b: number) => Math.abs(a / b - 1) > JUMP;
  for (let i = 0; i < src.length; i++) {
    const [k, pe] = src[i];
    const prev = keep[keep.length - 1]?.[1], next = src[i + 1]?.[1];
    const bad = prev != null && far(pe, prev) && (next == null ? true : far(pe, next) && !far(prev, next));
    (bad ? rejected : keep).push([k, pe]);
  }
  const out = { series: keep, rejected };
  cleaned.set(w, out);
  return out;
}
const S = (w: WorldPe) => wpeClean(w).series;

// December (or latest available) P/E for a calendar year.
export const wpeYearEnd = (w: WorldPe, y: number): number | null => {
  let best: number | null = null;
  for (const [k, pe] of S(w)) if (Math.floor(k / 12) === y) best = pe;
  return best;
};

export const wpeLatest = (w: WorldPe): { year: number; month: number; pe: number } | null => {
  const s = S(w), last = s[s.length - 1];
  return last ? { year: Math.floor(last[0] / 12), month: last[0] % 12, pe: last[1] } : null;
};

// Readings rejected by the glitch filter in the last 12 months (for disclosure).
export const wpeRecentRejects = (w: WorldPe): { month: string; pe: number }[] => {
  const s = w.series, lastK = s[s.length - 1]?.[0] ?? 0;
  return wpeClean(w).rejected.filter(([k]) => k > lastK - 12).map(([k, pe]) => ({ month: `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`, pe }));
};

// Average P/E over the trailing N years of the series (simple mean).
export const wpeAverage = (w: WorldPe, years: number): number | null => {
  const s = S(w), last = s[s.length - 1]?.[0];
  if (last == null) return null;
  const xs = s.filter(([k]) => k > last - years * 12).map(([, pe]) => pe);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
};

export interface DamodaranErp { erp: number; previous: number | null; asOf: string }

export async function fetchDamodaranErp(): Promise<DamodaranErp> {
  const r = await fetch("https://pages.stern.nyu.edu/~adamodar/New_Home_Page/home.htm", { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`Damodaran ${r.status}`);
  const text = (await r.text()).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const cur = text.match(/Implied ERP on ([A-Za-z]+ \d{1,2}, \d{4}) = ([\d.]+)\s*%/);
  if (!cur) throw new Error("Damodaran: implied ERP not found");
  const prev = text.match(/Implied ERP in previous month = ([\d.]+)\s*%/);
  return { erp: Number(cur[2]) / 100, previous: prev ? Number(prev[1]) / 100 : null, asOf: cur[1] };
}
