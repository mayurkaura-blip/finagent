// Macro data from FRED (St. Louis Fed) — the live rates/inflation/USD backdrop
// that drives especially precious-metals and rate-sensitive analysis. Free API
// key required (env.FRED_API_KEY); degrades gracefully to {available:false} when
// absent, so the app never breaks. All values are the latest reported observations.

import type { Env } from "./types";

const FRED = "https://api.stlouisfed.org/fred/series/observations";

interface Entry<T> { v: T; exp: number }
const cache = new Map<string, Entry<unknown>>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.v as T;
  const v = await fn();
  cache.set(key, { v, exp: Date.now() + ttlMs });
  return v;
}

export interface MacroSeriesPoint {
  id: string;
  label: string;
  value: number | null;
  date: string | null;
  unit: string;
}

export interface MacroSnapshot {
  available: boolean;
  reason?: string;
  series: MacroSeriesPoint[];
  regime?: string; // one-line read of the macro backdrop for metals/risk assets
  asOf: string;
  source: string;
}

const SERIES: { id: string; label: string; unit: string }[] = [
  { id: "DGS10", label: "10-Year Treasury Yield", unit: "%" },
  { id: "DFII10", label: "10-Year Real Yield (TIPS)", unit: "%" },
  { id: "T10YIE", label: "10-Year Inflation Expectation", unit: "%" },
  { id: "FEDFUNDS", label: "Fed Funds Rate", unit: "%" },
  { id: "CPIAUCSL", label: "CPI (index)", unit: "idx" },
  { id: "DTWEXBGS", label: "US Dollar Index (broad)", unit: "idx" },
  { id: "VIXCLS", label: "VIX (volatility)", unit: "" },
];

async function latest(env: Env, id: string): Promise<{ value: number | null; date: string | null }> {
  const url = `${FRED}?series_id=${id}&api_key=${env.FRED_API_KEY}&file_type=json&sort_order=desc&limit=1`;
  const r = await fetch(url, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`FRED ${id} ${r.status}`);
  const j = (await r.json()) as any;
  const obs = j?.observations?.[0];
  const raw = obs?.value;
  const value = raw === "." || raw == null ? null : Number(raw);
  return { value: isFinite(value as number) ? (value as number) : null, date: obs?.date ?? null };
}

export function macroConfigured(env: Env): boolean {
  return !!env.FRED_API_KEY;
}

export async function getMacro(env: Env): Promise<MacroSnapshot> {
  if (!macroConfigured(env)) {
    return { available: false, reason: "FRED_API_KEY not set", series: [], asOf: new Date().toISOString(), source: "FRED" };
  }
  return cached("macro:snapshot", 6 * 60 * 60_000, async () => {
    const points = await Promise.all(
      SERIES.map(async (s) => {
        try {
          const { value, date } = await latest(env, s.id);
          return { id: s.id, label: s.label, value, date, unit: s.unit } as MacroSeriesPoint;
        } catch {
          return { id: s.id, label: s.label, value: null, date: null, unit: s.unit } as MacroSeriesPoint;
        }
      }),
    );
    const get = (id: string) => points.find((p) => p.id === id)?.value ?? null;
    const realYield = get("DFII10");
    const usd = get("DTWEXBGS");

    // A short, honest read of the backdrop for gold/silver & risk assets. Real
    // yields are the dominant driver of gold (inverse); a strong USD is a headwind.
    let regime = "Mixed macro backdrop.";
    if (realYield != null) {
      if (realYield >= 2) regime = `High real yields (${realYield}%) are a headwind for gold/silver; they favor cash & bonds over non-yielding assets.`;
      else if (realYield <= 0.5) regime = `Low/negative real yields (${realYield}%) are supportive for gold/silver and long-duration risk assets.`;
      else regime = `Moderate real yields (${realYield}%) — a neutral-to-slight headwind for precious metals.`;
    }

    return {
      available: true,
      series: points,
      regime,
      asOf: new Date().toISOString(),
      source: "FRED (St. Louis Fed)",
    };
  });
}

export function macroToContext(m: MacroSnapshot): string {
  if (!m.available) return `MACRO (FRED): unavailable (${m.reason}).`;
  const line = m.series
    .filter((p) => p.value != null)
    .map((p) => `${p.label} ${p.value}${p.unit === "%" ? "%" : p.unit === "idx" ? "" : ""}`)
    .join("; ");
  return `MACRO BACKDROP (FRED, latest) — ${line}. ${m.regime}`;
}
