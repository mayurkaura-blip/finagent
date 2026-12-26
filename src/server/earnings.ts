// Earnings calendar — next/last report dates plus consensus EPS & revenue
// estimates. Primary source is Yahoo Finance (keyless, covers US + NSE/BSE),
// which now requires a cookie + "crumb" session for its quote endpoints; we
// bootstrap one and cache it. Finnhub's free earnings calendar is the fallback
// for US symbols when FINNHUB_API_KEY is set. Non-equities return available:false.

import { UA, resolveSymbol } from "./market";
import { analystsConfigured } from "./analysts";
import type { Env } from "./types";

export interface EarningsInfo {
  symbol: string;
  available: boolean;
  reason?: string;
  next: string | null; // ISO date-time of the next expected report
  isEstimate: boolean; // true when the company hasn't confirmed the date yet
  last: string | null; // ISO date-time of the most recent report
  epsEstimate?: number | null;
  epsLow?: number | null;
  epsHigh?: number | null;
  revenueEstimate?: number | null;
  revenueLow?: number | null;
  revenueHigh?: number | null;
  currency?: string;
  source: string;
}

interface Entry<T> { v: T; exp: number }
const cache = new Map<string, Entry<unknown>>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.v as T;
  const v = await fn();
  cache.set(key, { v, exp: Date.now() + ttlMs });
  return v;
}

const TTL = 6 * 60 * 60_000;
const DAY = 86_400_000;

// ---------------------------------------------------------------- Yahoo session
let session: { cookie: string; crumb: string; exp: number } | null = null;
let sessionBlockedUntil = 0; // after a failed handshake (e.g. 429), back off instead of hammering Yahoo

async function yahooSession(force = false): Promise<{ cookie: string; crumb: string }> {
  if (!force && session && session.exp > Date.now()) return session;
  if (Date.now() < sessionBlockedUntil) throw new Error("yahoo: session backoff");
  const r = await fetch("https://fc.yahoo.com/", { headers: { "User-Agent": UA }, redirect: "manual" });
  const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error("yahoo: no session cookie");
  const cr = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
    headers: { "User-Agent": UA, Cookie: cookie },
  });
  const crumb = (await cr.text()).trim();
  if (!cr.ok || !crumb || crumb.includes("<")) {
    sessionBlockedUntil = Date.now() + 60_000;
    throw new Error(`yahoo: crumb ${cr.status}`);
  }
  session = { cookie, crumb, exp: Date.now() + TTL };
  return session;
}

export async function yahooAuthed(path: string): Promise<any> {
  for (const force of [false, true]) {
    const s = await yahooSession(force);
    const sep = path.includes("?") ? "&" : "?";
    const r = await fetch(`https://query2.finance.yahoo.com${path}${sep}crumb=${encodeURIComponent(s.crumb)}`, {
      headers: { "User-Agent": UA, Cookie: s.cookie, Accept: "application/json" },
    });
    if (r.status === 401 || r.status === 403) continue; // stale session — refresh once
    if (!r.ok) throw new Error(`yahoo ${r.status}`);
    return r.json();
  }
  throw new Error("yahoo: unauthorized");
}

const iso = (sec: number | null | undefined) => (sec ? new Date(sec * 1000).toISOString() : null);
const raw = (x: any): number | null => (typeof x?.raw === "number" ? x.raw : null);

// Only equities have earnings; map display symbols to Yahoo tickers.
function yahooTicker(symbol: string): string | null {
  const r = resolveSymbol(symbol);
  return r.assetType === "equity" && r.yahoo ? r.yahoo : null;
}

function unavailable(symbol: string, reason: string, source = "Yahoo Finance"): EarningsInfo {
  return { symbol, available: false, reason, next: null, isEstimate: false, last: null, source };
}

// ---------------------------------------------------------------- Finnhub fallback (US only)
async function finnhubEarnings(env: Env, symbol: string, ticker: string): Promise<EarningsInfo> {
  const from = new Date(Date.now() - DAY).toISOString().slice(0, 10);
  const to = new Date(Date.now() + 120 * DAY).toISOString().slice(0, 10);
  const r = await fetch(
    `https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&symbol=${encodeURIComponent(ticker)}&token=${env.FINNHUB_API_KEY}`,
    { headers: { Accept: "application/json" } },
  );
  if (!r.ok) throw new Error(`Finnhub ${r.status}`);
  const j = (await r.json()) as any;
  const e = (j?.earningsCalendar ?? []).sort((a: any, b: any) => a.date.localeCompare(b.date))[0];
  if (!e) return unavailable(symbol, "no upcoming earnings found", "Finnhub");
  return {
    symbol,
    available: true,
    next: new Date(`${e.date}T00:00:00Z`).toISOString(),
    isEstimate: false,
    last: null,
    epsEstimate: e.epsEstimate ?? null,
    revenueEstimate: e.revenueEstimate ?? null,
    currency: "USD",
    source: "Finnhub",
  };
}

// ---------------------------------------------------------------- public API
// Batch lookup of next/last earnings dates (one Yahoo call for all symbols).
export async function getEarnings(env: Env, symbols: string[]): Promise<Record<string, EarningsInfo>> {
  const out: Record<string, EarningsInfo> = {};
  const want: { symbol: string; ticker: string }[] = [];
  for (const symbol of symbols) {
    const ticker = yahooTicker(symbol);
    if (!ticker) out[symbol] = unavailable(symbol, "earnings apply to individual stocks only");
    else {
      const hit = cache.get(`earn:${ticker}`);
      if (hit && hit.exp > Date.now()) out[symbol] = { ...(hit.v as EarningsInfo), symbol };
      else want.push({ symbol, ticker });
    }
  }
  if (!want.length) return out;

  try {
    const tickers = [...new Set(want.map((w) => w.ticker))];
    const j = await yahooAuthed(
      `/v7/finance/quote?symbols=${encodeURIComponent(tickers.join(","))}&fields=earningsTimestamp,earningsTimestampStart,earningsTimestampEnd,isEarningsDateEstimate,currency`,
    );
    const bySym = new Map<string, any>((j?.quoteResponse?.result ?? []).map((q: any) => [q.symbol, q]));
    for (const { symbol, ticker } of want) {
      const q = bySym.get(ticker);
      const start = q?.earningsTimestampStart ?? null;
      const next = start && start * 1000 >= Date.now() - DAY ? iso(start) : null;
      const info: EarningsInfo = q && (next || q.earningsTimestamp)
        ? { symbol, available: true, next, isEstimate: !!q.isEarningsDateEstimate, last: iso(q.earningsTimestamp), currency: q.currency, source: "Yahoo Finance" }
        : unavailable(symbol, "no earnings dates published");
      cache.set(`earn:${ticker}`, { v: info, exp: Date.now() + TTL });
      out[symbol] = info;
    }
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    await Promise.all(
      want.map(async ({ symbol, ticker }) => {
        const us = !/\.(NS|BO)$/i.test(ticker);
        out[symbol] = us && analystsConfigured(env)
          ? await finnhubEarnings(env, symbol, ticker).catch((err) => unavailable(symbol, String(err?.message ?? err), "Finnhub"))
          : unavailable(symbol, reason);
      }),
    );
  }
  return out;
}

// Single symbol with consensus EPS & revenue estimates for the upcoming report.
export async function getEarningsDetail(env: Env, symbol: string): Promise<EarningsInfo> {
  const base = (await getEarnings(env, [symbol]))[symbol];
  const ticker = yahooTicker(symbol);
  if (!ticker || !base.available || base.source !== "Yahoo Finance") return base;
  try {
    const cal = await cached(`earn-detail:${ticker}`, TTL, async () => {
      const j = await yahooAuthed(`/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=calendarEvents`);
      return j?.quoteSummary?.result?.[0]?.calendarEvents?.earnings ?? null;
    });
    if (!cal) return base;
    return {
      ...base,
      epsEstimate: raw(cal.earningsAverage),
      epsLow: raw(cal.earningsLow),
      epsHigh: raw(cal.earningsHigh),
      revenueEstimate: raw(cal.revenueAverage),
      revenueLow: raw(cal.revenueLow),
      revenueHigh: raw(cal.revenueHigh),
    };
  } catch {
    return base;
  }
}

export function earningsToContext(e: EarningsInfo): string {
  if (!e.available) return `EARNINGS: n/a (${e.reason}).`;
  const parts: string[] = [];
  if (e.next) {
    const days = Math.round((Date.parse(e.next) - Date.now()) / DAY);
    parts.push(`next report ${e.next.slice(0, 10)} (${days <= 0 ? "today/imminent" : `in ${days} days`}${e.isEstimate ? ", estimated date" : ", confirmed"})`);
  }
  if (e.epsEstimate != null) parts.push(`consensus EPS ${e.epsEstimate.toFixed(2)}${e.epsLow != null && e.epsHigh != null ? ` (range ${e.epsLow.toFixed(2)}–${e.epsHigh.toFixed(2)})` : ""}`);
  if (e.revenueEstimate != null) parts.push(`consensus revenue ${(e.revenueEstimate / 1e9).toFixed(2)}B ${e.currency ?? ""}`.trim());
  if (e.last) parts.push(`last reported ${e.last.slice(0, 10)}`);
  return `EARNINGS CALENDAR (${e.source}) for ${e.symbol}: ${parts.join("; ")}. Expect elevated volatility around the report date.`;
}
