// Analyst consensus + company profile from Finnhub — forward-looking Wall-Street
// sentiment that complements the SEC-filing scorecard (which is backward-looking).
// Free API key required (env.FINNHUB_API_KEY); degrades to {available:false} when
// absent. Uses only free-tier endpoints (recommendation trends, profile2) — the
// price-target endpoint is premium and deliberately avoided.

import type { Env } from "./types";

const FH = "https://finnhub.io/api/v1";

interface Entry<T> { v: T; exp: number }
const cache = new Map<string, Entry<unknown>>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.v as T;
  const v = await fn();
  cache.set(key, { v, exp: Date.now() + ttlMs });
  return v;
}

export interface AnalystView {
  available: boolean;
  reason?: string;
  symbol: string;
  name?: string;
  industry?: string;
  marketCap?: number | null;
  consensus?: string; // Strong Buy | Buy | Hold | Sell | Strong Sell
  counts?: { strongBuy: number; buy: number; hold: number; sell: number; strongSell: number };
  period?: string;
  asOf: string;
  source: string;
}

export function analystsConfigured(env: Env): boolean {
  return !!env.FINNHUB_API_KEY;
}

async function fh(env: Env, path: string): Promise<any> {
  const sep = path.includes("?") ? "&" : "?";
  const r = await fetch(`${FH}${path}${sep}token=${env.FINNHUB_API_KEY}`, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`Finnhub ${r.status}`);
  return r.json();
}

function consensusLabel(c: { strongBuy: number; buy: number; hold: number; sell: number; strongSell: number }): string {
  // Weighted mean on a 1 (Strong Buy) .. 5 (Strong Sell) scale, then bucketed.
  const total = c.strongBuy + c.buy + c.hold + c.sell + c.strongSell;
  if (!total) return "No coverage";
  const score = (c.strongBuy * 1 + c.buy * 2 + c.hold * 3 + c.sell * 4 + c.strongSell * 5) / total;
  if (score <= 1.5) return "Strong Buy";
  if (score <= 2.5) return "Buy";
  if (score <= 3.5) return "Hold";
  if (score <= 4.5) return "Sell";
  return "Strong Sell";
}

export async function getAnalystView(env: Env, symbol: string): Promise<AnalystView> {
  const sym = symbol.trim().toUpperCase();
  const base: AnalystView = { available: false, symbol: sym, asOf: new Date().toISOString(), source: "Finnhub" };
  if (!analystsConfigured(env)) return { ...base, reason: "FINNHUB_API_KEY not set" };
  return cached(`analyst:${sym}`, 6 * 60 * 60_000, async () => {
    try {
      const [recs, profile] = await Promise.all([
        fh(env, `/stock/recommendation?symbol=${encodeURIComponent(sym)}`).catch(() => null),
        fh(env, `/stock/profile2?symbol=${encodeURIComponent(sym)}`).catch(() => null),
      ]);
      const latest = Array.isArray(recs) && recs.length ? recs[0] : null;
      if (!latest && !profile?.name) {
        return { ...base, reason: "no analyst coverage (US equities only)" };
      }
      const counts = latest
        ? {
            strongBuy: latest.strongBuy ?? 0,
            buy: latest.buy ?? 0,
            hold: latest.hold ?? 0,
            sell: latest.sell ?? 0,
            strongSell: latest.strongSell ?? 0,
          }
        : undefined;
      return {
        available: true,
        symbol: sym,
        name: profile?.name,
        industry: profile?.finnhubIndustry,
        marketCap: profile?.marketCapitalization ?? null,
        consensus: counts ? consensusLabel(counts) : undefined,
        counts,
        period: latest?.period,
        asOf: new Date().toISOString(),
        source: "Finnhub",
      };
    } catch (e) {
      return { ...base, reason: e instanceof Error ? e.message : String(e) };
    }
  });
}

export function analystToContext(a: AnalystView): string {
  if (!a.available) return `ANALYST VIEW (Finnhub): unavailable (${a.reason}).`;
  const c = a.counts;
  const breakdown = c ? ` (${c.strongBuy} strong buy / ${c.buy} buy / ${c.hold} hold / ${c.sell} sell / ${c.strongSell} strong sell)` : "";
  return `ANALYST CONSENSUS (Finnhub${a.period ? `, ${a.period}` : ""}) for ${a.name || a.symbol}: ${a.consensus ?? "n/a"}${breakdown}. Wall-Street's forward view — complements the SEC-filing fundamentals.`;
}
