// India index data from NSE's public daily archive: one CSV per trading day
// (nsearchives.nseindia.com/content/indices/ind_close_all_DDMMYYYY.csv) listing
// every NSE index with its close and the official P/E, P/B and dividend yield.
// One file per year-end gives a 10+ year valuation history straight from the
// index provider (back to 2014). Holidays/weekends return 404.

export interface IndiaIndexDef {
  id: string;
  name: string; // current NSE name
  aliases: string[]; // older names in the archive (CNX era)
  kind: "broad" | "sector";
  financial?: boolean; // banks/financials: earnings ≈ owner earnings
  etf?: { symbol: string; ter: number | null };
  blurb: string;
}

// Expense ratios (TER) from AMFI / fund-house disclosures, Nov–Dec 2026.
export const INDIA_INDEXES: IndiaIndexDef[] = [
  { id: "NIFTY50", name: "Nifty 50", aliases: ["CNX Nifty", "S&P CNX Nifty"], kind: "broad", etf: { symbol: "NIFTYBEES.NS", ter: 0.04 }, blurb: "India's 50 largest, most liquid companies — the benchmark." },
  { id: "NIFTYNEXT50", name: "Nifty Next 50", aliases: ["CNX Nifty Junior"], kind: "broad", etf: { symbol: "JUNIORBEES.NS", ter: 0.24 }, blurb: "Companies ranked 51–100 — tomorrow's Nifty 50 candidates." },
  { id: "NIFTY100", name: "Nifty 100", aliases: ["CNX 100"], kind: "broad", blurb: "Top 100 companies (Nifty 50 + Next 50)." },
  { id: "NIFTY500", name: "Nifty 500", aliases: ["CNX 500"], kind: "broad", blurb: "The broad market — about 93% of NSE's free-float market cap." },
  { id: "MIDCAP150", name: "Nifty Midcap 150", aliases: [], kind: "broad", etf: { symbol: "MID150BEES.NS", ter: 0.27 }, blurb: "Mid-sized companies ranked 101–250." },
  { id: "SMALLCAP250", name: "Nifty Smallcap 250", aliases: [], kind: "broad", blurb: "Small companies ranked 251–500 — volatile." },
  { id: "BANK", name: "Nifty Bank", aliases: ["CNX Bank", "Bank Nifty"], kind: "sector", financial: true, etf: { symbol: "BANKBEES.NS", ter: 0.2 }, blurb: "The most liquid large Indian banks." },
  { id: "PVTBANK", name: "Nifty Private Bank", aliases: [], kind: "sector", financial: true, blurb: "Private-sector banks." },
  { id: "PSUBANK", name: "Nifty PSU Bank", aliases: ["CNX PSU Bank"], kind: "sector", financial: true, etf: { symbol: "PSUBNKBEES.NS", ter: 0.5 }, blurb: "State-owned banks." },
  { id: "FINSERV", name: "Nifty Financial Services", aliases: ["CNX Finance"], kind: "sector", financial: true, blurb: "Banks, NBFCs, insurers and exchanges." },
  { id: "IT", name: "Nifty IT", aliases: ["CNX IT"], kind: "sector", etf: { symbol: "ITBEES.NS", ter: 0.27 }, blurb: "IT services exporters." },
  { id: "PHARMA", name: "Nifty Pharma", aliases: ["CNX Pharma"], kind: "sector", etf: { symbol: "PHARMABEES.NS", ter: 0.23 }, blurb: "Pharmaceutical manufacturers." },
  { id: "HEALTHCARE", name: "Nifty Healthcare Index", aliases: [], kind: "sector", blurb: "Pharma, hospitals and diagnostics." },
  { id: "FMCG", name: "Nifty FMCG", aliases: ["CNX FMCG"], kind: "sector", etf: { symbol: "FMCGIETF.NS", ter: 0.17 }, blurb: "Consumer staples brands." },
  { id: "AUTO", name: "Nifty Auto", aliases: ["CNX Auto"], kind: "sector", etf: { symbol: "AUTOBEES.NS", ter: null }, blurb: "Carmakers, two-wheelers and auto parts." },
  { id: "METAL", name: "Nifty Metal", aliases: ["CNX Metal"], kind: "sector", etf: { symbol: "METALIETF.NS", ter: null }, blurb: "Steel, aluminium and mining — highly cyclical." },
  { id: "ENERGY", name: "Nifty Energy", aliases: ["CNX Energy"], kind: "sector", blurb: "Oil, gas and power companies." },
  { id: "OILGAS", name: "Nifty Oil & Gas", aliases: [], kind: "sector", blurb: "Refiners, gas distributors and upstream producers." },
  { id: "REALTY", name: "Nifty Realty", aliases: ["CNX Realty"], kind: "sector", blurb: "Real-estate developers — cyclical." },
  { id: "INFRA", name: "Nifty Infrastructure", aliases: ["CNX Infrastructure"], kind: "sector", blurb: "Infrastructure, utilities, telecom and construction." },
  { id: "CONSUMPTION", name: "Nifty India Consumption", aliases: ["CNX Consumption"], kind: "sector", blurb: "Domestic consumption plays across sectors." },
  { id: "CONSDURABLES", name: "Nifty Consumer Durables", aliases: [], kind: "sector", blurb: "Appliances, jewellery and consumer electronics." },
  { id: "MEDIA", name: "Nifty Media", aliases: ["CNX Media"], kind: "sector", blurb: "Broadcasting, film and entertainment." },
  { id: "CPSE", name: "Nifty CPSE", aliases: ["CPSE"], kind: "sector", etf: { symbol: "CPSEETF.NS", ter: 0.07 }, blurb: "Central public-sector enterprises (government-owned)." },
];

const WANTED = new Set(INDIA_INDEXES.flatMap((d) => [d.name, ...d.aliases].map((n) => n.toLowerCase())));

// close, P/E, P/B, dividend yield
export type NseRow = [number, number | null, number | null, number | null];
export interface NseDay { date: string; rows: Record<string, NseRow> }

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const pad = (n: number) => String(n).padStart(2, "0");
const num = (s: string | undefined) => {
  const v = Number((s ?? "").trim());
  return s && s.trim() !== "" && s.trim() !== "-" && isFinite(v) && v > 0 ? v : null;
};

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// NSE switched index P/E from standalone to consolidated earnings at the close
// of 31 Mar 2021. These two trading days bracket the change and are used to
// splice the older history onto the consolidated basis.
export const NSE_SWITCH = { pre: new Date(Date.UTC(2021, 2, 30)), post: new Date(Date.UTC(2021, 2, 31)), lastYearBefore: 2020 };

export async function fetchDay(d: Date): Promise<NseDay | null> {
  const stamp = `${pad(d.getUTCDate())}${pad(d.getUTCMonth() + 1)}${d.getUTCFullYear()}`;
  const r = await fetch(`https://nsearchives.nseindia.com/content/indices/ind_close_all_${stamp}.csv`, {
    headers: { "User-Agent": UA, Referer: "https://www.nseindia.com/" },
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`NSE archive ${r.status}`);
  const lines = (await r.text()).split(/\r?\n/).filter(Boolean);
  const head = splitCsv(lines[0]).map((h) => h.trim().toLowerCase());
  const col = (name: string) => head.indexOf(name);
  const [iName, iClose, iPe, iPb, iDy] = [col("index name"), col("closing index value"), col("p/e"), col("p/b"), col("div yield")];
  if (iName < 0 || iClose < 0 || iPe < 0) throw new Error("NSE archive: unexpected columns");
  const rows: Record<string, NseRow> = {};
  for (const line of lines.slice(1)) {
    const c = splitCsv(line);
    const name = (c[iName] ?? "").trim();
    const close = num(c[iClose]);
    if (!WANTED.has(name.toLowerCase()) || close == null) continue;
    rows[name.toLowerCase()] = [close, num(c[iPe]), num(c[iPb]), num(c[iDy])];
  }
  return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, rows };
}

// Last trading day of December for a given year.
export async function fetchNseYearEnd(year: number): Promise<NseDay | null> {
  for (let day = 31; day >= 20; day--) {
    const r = await fetchDay(new Date(Date.UTC(year, 11, day)));
    if (r) return r;
  }
  return null;
}

// Most recent trading day (looks back up to two weeks for holidays).
export async function fetchNseLatest(): Promise<NseDay | null> {
  const now = Date.now();
  for (let back = 0; back <= 14; back++) {
    const r = await fetchDay(new Date(now - back * 86_400_000));
    if (r) return r;
  }
  return null;
}

export const nseLookup = (day: NseDay | null, def: IndiaIndexDef): NseRow | null => {
  if (!day) return null;
  for (const n of [def.name, ...def.aliases]) {
    const r = day.rows[n.toLowerCase()];
    if (r) return r;
  }
  return null;
};
