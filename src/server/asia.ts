// Official index valuation histories for China, Japan and South Korea — the
// same kind of source NSE provides for India (index level + official P/E, and
// P/B / dividend yield where published):
//   China  — China Securities Index Co. (csindex.com.cn): daily close + P/E since 2014
//   Japan  — Nikkei Inc. (indexes.nikkei.co.jp): Nikkei 225 close, P/E, P/B, dividend yield
//   Korea  — Korea Exchange data portal (data.krx.co.kr): close, P/E, P/B, dividend yield

export interface TopDownDef {
  id: string;
  code: string; // provider code
  name: string;
  kind: "broad" | "sector";
  financial?: boolean;
  etf?: { symbol: string; ter: number | null };
  alts?: string[]; // US-listed funds (live expense ratios from quotes)
  blurb: string;
}

// close, P/E, P/B, dividend yield (%)
export type Row = [number, number | null, number | null, number | null];
export interface Snapshot { date: string; row: Row }
export interface History { yearEnd: Record<number, Row>; latest: Snapshot | null }

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const num = (s: unknown) => {
  const v = Number(String(s ?? "").replace(/,/g, "").trim());
  return s != null && String(s).trim() !== "" && String(s).trim() !== "-" && isFinite(v) && v > 0 ? v : null;
};
const ymd = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;

// ---------------------------------------------------------------- China (CSI)
export const CHINA_INDEXES: TopDownDef[] = [
  { id: "CSI300", code: "000300", name: "CSI 300", kind: "broad", etf: { symbol: "510300.SS", ter: null }, alts: ["ASHR"], blurb: "The 300 largest A-shares on Shanghai and Shenzhen — China's benchmark." },
  { id: "SSE50", code: "000016", name: "SSE 50", kind: "broad", etf: { symbol: "510050.SS", ter: null }, blurb: "50 mega-caps on the Shanghai exchange (banks, insurers, liquor)." },
  { id: "CSI500", code: "000905", name: "CSI 500", kind: "broad", etf: { symbol: "510500.SS", ter: null }, alts: ["ASHS"], blurb: "Mid-caps ranked after the CSI 300." },
  { id: "CSI1000", code: "000852", name: "CSI 1000", kind: "broad", etf: { symbol: "512100.SS", ter: null }, blurb: "Small-caps ranked after the CSI 800." },
  { id: "CSI300ENERGY", code: "000908", name: "CSI 300 Energy", kind: "sector", blurb: "Coal, oil and gas producers." },
  { id: "CSI300MATERIALS", code: "000909", name: "CSI 300 Materials", kind: "sector", blurb: "Chemicals, metals, mining and building materials." },
  { id: "CSI300INDUSTRIALS", code: "000910", name: "CSI 300 Industrials", kind: "sector", blurb: "Machinery, batteries, electrical equipment and transport." },
  { id: "CSI300CONSDISC", code: "000911", name: "CSI 300 Consumer Discretionary", kind: "sector", blurb: "Autos, EVs, appliances and leisure." },
  { id: "CSI300STAPLES", code: "000912", name: "CSI 300 Consumer Staples", kind: "sector", blurb: "Baijiu (liquor), food and beverages." },
  { id: "CSI300HEALTH", code: "000913", name: "CSI 300 Health Care", kind: "sector", blurb: "Pharma, devices and medical services." },
  { id: "CSI300FINANCIALS", code: "000914", name: "CSI 300 Financials & Real Estate", kind: "sector", financial: true, blurb: "Banks, insurers, brokers and developers." },
  { id: "CSI300IT", code: "000915", name: "CSI 300 Information Technology", kind: "sector", blurb: "Semiconductors, electronics and software." },
  { id: "CSI300COMM", code: "000916", name: "CSI 300 Communication Services", kind: "sector", blurb: "Telecom carriers, media and gaming." },
  { id: "CSI300UTILITIES", code: "000917", name: "CSI 300 Utilities", kind: "sector", blurb: "Power generation (hydro, nuclear, thermal)." },
];

export async function fetchCsi(code: string): Promise<History> {
  const url = `https://www.csindex.com.cn/csindex-home/perf/index-perf?indexCode=${code}&startDate=20141201&endDate=${ymd(new Date())}`;
  let r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  // CSI throttles bursts (403/429): back off and retry.
  for (let i = 1; i <= 3 && (r.status === 403 || r.status === 429); i++) {
    await new Promise((res) => setTimeout(res, 2000 * i));
    r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  }
  if (!r.ok) throw new Error(`CSI ${code} ${r.status}`);
  const rows = (((await r.json()) as any).data ?? []) as { tradeDate: string; close: number; peg: number }[];
  const yearEnd: Record<number, Row> = {};
  let latest: Snapshot | null = null;
  for (const x of rows) {
    const close = num(x.close);
    if (close == null) continue;
    const row: Row = [close, num(x.peg), null, null];
    yearEnd[Number(x.tradeDate.slice(0, 4))] = row; // ascending → last trading day of each year wins
    latest = { date: `${x.tradeDate.slice(0, 4)}-${x.tradeDate.slice(4, 6)}-${x.tradeDate.slice(6, 8)}`, row };
  }
  if (latest) delete yearEnd[Number(latest.date.slice(0, 4))]; // current year isn't a completed year-end
  return { yearEnd, latest };
}

// ---------------------------------------------------------------- Japan (Nikkei 225)
export const JAPAN_INDEXES: TopDownDef[] = [
  { id: "N225", code: "N225", name: "Nikkei 225", kind: "broad", etf: { symbol: "1321.T", ter: null }, alts: ["EWJ", "FLJP"], blurb: "Japan's best-known index of 225 blue chips (price-weighted)." },
];

const MON: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

// One month of a Nikkei statistics table: [ISO date, ...numbers][].
async function nikkeiMonth(list: string, y: number, m: number): Promise<[string, number[]][]> {
  const r = await fetch(`https://indexes.nikkei.co.jp/en/nkave/statistics/dataload?list=${list}&year=${y}&month=${m}`, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`Nikkei ${list} ${r.status}`);
  const text = (await r.text()).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const out: [string, number[]][] = [];
  for (const m2 of text.matchAll(/([A-Z][a-z]{2})\/(\d{2})\/(\d{4})((?:\s+[\d,]+\.\d+)+)/g)) {
    const nums = m2[4].trim().split(/\s+/).map((x) => Number(x.replace(/,/g, "")));
    out.push([`${m2[3]}-${String(MON[m2[1]]).padStart(2, "0")}-${m2[2]}`, nums]);
  }
  return out;
}

// Close (daily table col 4), P/E and P/B on the index-weight basis (col 2), dividend yield index-weight (col 2).
async function nikkeiSnapshot(y: number, m: number): Promise<Snapshot | null> {
  const [daily, per, pbr, div] = await Promise.all(["daily", "per", "pbr", "dividend"].map((l) => nikkeiMonth(l, y, m).catch(() => [] as [string, number[]][])));
  const last = daily[daily.length - 1];
  if (!last) return null;
  const on = (rows: [string, number[]][]) => rows.find((r) => r[0] === last[0])?.[1][1] ?? rows[rows.length - 1]?.[1][1] ?? null;
  return { date: last[0], row: [last[1][3], on(per), on(pbr), on(div)] };
}

export async function fetchNikkeiYearEnd(y: number): Promise<Row | null> {
  return (await nikkeiSnapshot(y, 12))?.row ?? null;
}

export async function fetchNikkeiLatest(): Promise<Snapshot | null> {
  const now = new Date();
  return (await nikkeiSnapshot(now.getUTCFullYear(), now.getUTCMonth() + 1)) ??
    (await nikkeiSnapshot(now.getUTCMonth() === 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear(), now.getUTCMonth() === 0 ? 12 : now.getUTCMonth()));
}

// ---------------------------------------------------------------- South Korea (KRX)
const k200 = (code: string, sector: string, blurb: string, financial = false): TopDownDef =>
  ({ id: `K200_${code}`, code: `1/${code}`, name: `KOSPI 200 ${sector}`, kind: "sector", financial, blurb });

export const KOREA_INDEXES: TopDownDef[] = [
  { id: "KOSPI", code: "1/001", name: "KOSPI", kind: "broad", alts: ["EWY", "FLKR"], blurb: "Every stock on Korea's main board." },
  { id: "KOSPI200", code: "1/028", name: "KOSPI 200", kind: "broad", etf: { symbol: "069500.KS", ter: null }, alts: ["EWY", "FLKR"], blurb: "Korea's 200 largest companies — the benchmark (Samsung, SK Hynix, Hyundai)." },
  k200("155", "IT", "Semiconductors and electronics — Samsung Electronics, SK Hynix."),
  k200("156", "Financials", "Banks, insurers and brokers.", true),
  k200("150", "Communication Service", "Telecom carriers, internet platforms and games."),
  k200("158", "Consumer Discretionary", "Autos (Hyundai, Kia), retail and leisure."),
  k200("157", "Consumer Staples", "Food, beverages, tobacco and cosmetics."),
  k200("160", "Health Care", "Biotech and pharma (Samsung Biologics, Celltrion)."),
  k200("159", "Industrials", "Defense, machinery and trading companies."),
  k200("152", "Heavy Industries", "Shipbuilding and heavy engineering."),
  k200("154", "Energy & Chemicals", "Refiners, chemicals and batteries."),
  k200("153", "Steels & Materials", "Steel (POSCO) and materials."),
  k200("151", "Constructions", "Builders and engineering firms."),
];

async function krxRange(code: string, from: Date, to: Date): Promise<Snapshot | null> {
  const [t1, t2] = code.split("/");
  const r = await fetch("https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd", {
    method: "POST",
    headers: { "User-Agent": UA, Referer: "https://data.krx.co.kr/", "Content-Type": "application/x-www-form-urlencoded" },
    body: `bld=dbms/MDC/STAT/standard/MDCSTAT00702&locale=en&searchType=P&indTpCd=${t1}&indTpCd2=${t2}&strtDd=${ymd(from)}&endDd=${ymd(to)}`,
  });
  if (!r.ok) throw new Error(`KRX ${code} ${r.status}`);
  // Newest first; today's unfinished session can lack a P/E, so take the newest complete row.
  const top = ((((await r.json()) as any).output ?? []) as any[]).find((x) => num(x.CLSPRC_IDX) != null && num(x.WT_PER) != null);
  const close = num(top?.CLSPRC_IDX);
  if (!top || close == null) return null;
  return { date: String(top.TRD_DD).replace(/\//g, "-"), row: [close, num(top.WT_PER), num(top.WT_STKPRC_NETASST_RTO), num(top.DIV_YD)] };
}

export const fetchKrxYearEnd = async (code: string, y: number) =>
  (await krxRange(code, new Date(Date.UTC(y, 11, 1)), new Date(Date.UTC(y, 11, 31))))?.row ?? null;

export const fetchKrxLatest = (code: string) => krxRange(code, new Date(Date.now() - 25 * 86_400_000), new Date());
