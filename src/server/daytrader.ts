// Day Trade Setup engine — ported from Jakeschincariol/day-trader-skill.
//
// Implements three of the eleven skills as a stateless TypeScript module:
//   • trader-scanner / trader-entry  → Opening Range Breakout detection
//   • trader-exit                    → Stop (ORB-mid) + 2R target plan
//   • trader-timemachine             → Monte Carlo probability (500 replays)
//
// Data: Yahoo Finance 5-min + 60-day bars (same free endpoint already used).
// No new APIs. No Python. No containers. Runs in the same Worker.
// No orders are placed or suggested — educational information only.

import type { DayTradeSetup, ORBResult, ExitPlan, TimeMachineResult } from "./types";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124 Safari/537.36";

// ---------------------------------------------------------------- cache
interface Entry<T> { v: T; exp: number }
const cache = new Map<string, Entry<unknown>>();
function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.v as T);
  return fn().then(v => { cache.set(key, { v, exp: Date.now() + ttl }); return v; });
}

// ---------------------------------------------------------------- ET timezone
// US Eastern Time: UTC-5 (EST) or UTC-4 (EDT, 2nd Sun Mar → 1st Sun Nov).
function etOffsetMs(epochMs: number): number {
  const year = new Date(epochMs).getUTCFullYear();
  const march1dow = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const dstStart = Date.UTC(year, 2, 1 + (7 - march1dow) % 7 + 7, 7);  // 2 AM ET = 7 UTC
  const nov1dow = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const dstEnd = Date.UTC(year, 10, 1 + (7 - nov1dow) % 7, 6);           // 2 AM ET = 6 UTC
  return (epochMs >= dstStart && epochMs < dstEnd) ? -4 * 3600_000 : -5 * 3600_000;
}
function toET(epochMs: number): Date { return new Date(epochMs + etOffsetMs(epochMs)); }
function etMins(epochMs: number): number { const d = toET(epochMs); return d.getHours() * 60 + d.getMinutes(); }
function etDateStr(epochMs: number): string {
  const d = toET(epochMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// NYSE holidays 2026-2027 (matches trader-entry source list).
const NYSE_HOLIDAYS = new Set([
  "2026-01-01","2026-01-19","2026-02-16","2026-04-03","2026-05-25",
  "2026-06-19","2026-07-03","2026-09-07","2026-11-26","2026-12-25",
  "2027-01-01","2027-01-18","2027-02-15","2027-03-26","2027-05-31",
  "2027-06-18","2027-07-05","2027-09-06","2027-11-25","2027-12-24",
]);
function isMarketDay(epochMs: number): boolean {
  const d = toET(epochMs);
  return d.getDay() !== 0 && d.getDay() !== 6 && !NYSE_HOLIDAYS.has(etDateStr(epochMs));
}

// Market session constants (all in ET minutes from midnight).
const OPEN  = 9 * 60 + 30;    // 9:30 AM
const CLOSE = 16 * 60;         // 4:00 PM
const OR_BARS = 3;              // 15-min range = 3 × 5-min bars (9:30, 9:35, 9:40)
const NO_ENTRY_AFTER = 15 * 60 + 30;  // 15:30 (trader-entry default)
const FLAT_BY = 15 * 60 + 55;         // 15:55 (trader-exit default)
const SESSION_BARS = 78;        // 390 min / 5 = 78 bars in a full session
const REPLAYS = 500;            // Monte Carlo replays (timemachine default: 10,000; we use 500 for Worker CPU budget)

// ---------------------------------------------------------------- Yahoo 5-min bars
interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }

async function fetch5m(symbol: string, range: string): Promise<Bar[]> {
  for (const host of ["query1", "query2"]) {
    try {
      const r = await fetch(
        `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=5m`,
        { headers: { "User-Agent": UA } }
      );
      if (!r.ok) continue;
      const j = (await r.json()) as any;
      const res = j?.chart?.result?.[0];
      if (!res) continue;
      const ts: number[] = res.timestamp ?? [];
      const q = res.indicators?.quote?.[0] ?? {};
      const bars: Bar[] = [];
      for (let i = 0; i < ts.length; i++) {
        const c = q.close?.[i];
        if (c == null || !isFinite(c)) continue;
        bars.push({ t: ts[i] * 1000, o: q.open?.[i] ?? c, h: q.high?.[i] ?? c, l: q.low?.[i] ?? c, c, v: q.volume?.[i] ?? 0 });
      }
      return bars.sort((a, b) => a.t - b.t);
    } catch { /* try next host */ }
  }
  return [];
}

// ---------------------------------------------------------------- ORB detection
// Algorithm mirrors trader-scanner/scan.py + trader-entry/entry.py:
//   • Opening range = high/low of first OR_BARS × 5-min bars (9:30–9:40 bars)
//   • Trigger = first bar whose CLOSE (not wick) is above the range high
//   • Status progression: pre-open → forming → waiting → triggered | expired
export function detectORB(bars: Bar[], nowMs: number): ORBResult {
  const asOf = new Date(nowMs).toISOString();
  const nowET = etMins(nowMs);

  if (!isMarketDay(nowMs)) return { status: "market-closed", orbHigh: null, orbLow: null, orbMid: null, triggerPrice: null, triggerTime: null, currentPrice: null, asOf };
  if (nowET < OPEN) return { status: "pre-open", orbHigh: null, orbLow: null, orbMid: null, triggerPrice: null, triggerTime: null, currentPrice: null, asOf };

  const today = etDateStr(nowMs);
  const session = bars.filter(b => etDateStr(b.t) === today && etMins(b.t) >= OPEN && etMins(b.t) < CLOSE).sort((a, b) => a.t - b.t);
  if (!session.length) return { status: "no-data", orbHigh: null, orbLow: null, orbMid: null, triggerPrice: null, triggerTime: null, currentPrice: null, asOf };

  const currentPrice = session.at(-1)?.c ?? null;
  const rangeEnd = OPEN + OR_BARS * 5;  // 9:45 ET

  // Range bars: 9:30, 9:35, 9:40
  const rangeBars = session.filter(b => etMins(b.t) >= OPEN && etMins(b.t) < rangeEnd);
  if (rangeBars.length < OR_BARS && nowET < rangeEnd) {
    return { status: "forming", orbHigh: null, orbLow: null, orbMid: null, triggerPrice: null, triggerTime: null, currentPrice, asOf };
  }

  const orb = rangeBars.length >= OR_BARS ? rangeBars.slice(0, OR_BARS) : rangeBars;
  const orbHigh = Math.max(...orb.map(b => b.h));
  const orbLow  = Math.min(...orb.map(b => b.l));
  const orbMid  = Math.round((orbHigh + orbLow) / 2 * 100) / 100;

  // Post-range bars: look for the first close above orb_high
  const postRange = session.filter(b => etMins(b.t) >= rangeEnd);
  for (const bar of postRange) {
    if (bar.c > orbHigh) {
      const tET = toET(bar.t);
      const hh = String(tET.getHours()).padStart(2, "0");
      const mm = String(tET.getMinutes()).padStart(2, "0");
      return { status: "triggered", orbHigh, orbLow, orbMid, triggerPrice: Math.round(bar.c * 100) / 100, triggerTime: `${hh}:${mm} ET`, currentPrice, asOf };
    }
  }

  if (nowET >= NO_ENTRY_AFTER) return { status: "expired", orbHigh, orbLow, orbMid, triggerPrice: null, triggerTime: null, currentPrice, asOf };
  return { status: "waiting", orbHigh, orbLow, orbMid, triggerPrice: null, triggerTime: null, currentPrice, asOf };
}

// ---------------------------------------------------------------- Exit plan
// trader-exit/exit.py algorithm:
//   stop   = ORB midpoint, rounded down to the cent
//   target = entry + 2R (R = entry − stop), rounded up to the cent
function floor100(x: number): number { return Math.floor(x * 100) / 100; }
function ceil100(x:  number): number { return Math.ceil(x  * 100) / 100; }

export function computeExitPlan(entry: number, orbHigh: number, orbLow: number): ExitPlan {
  const orbMid = (orbHigh + orbLow) / 2;
  const stop   = floor100(orbMid);
  const risk   = Math.round((entry - stop) * 100) / 100;
  const target = ceil100(entry + 2 * risk);
  return {
    entry:       Math.round(entry  * 100) / 100,
    stop,
    target,
    risk,
    rewardRisk:  risk > 0 ? Math.round((target - entry) / risk * 10) / 10 : 0,
    flatBy:      "15:55 ET",
  };
}

// ---------------------------------------------------------------- Time Machine
// trader-timemachine/timemachine.py algorithm, condensed to 500 replays:
//   1. Fetch 60d of 5-min bars → split into full sessions
//   2. Build pool[slot] = all past bars' ratio (c / prev.c) at that slot
//   3. For each replay: walk from entry, pick random past ratio per slot
//   4. Stop → price ≤ stop; Target → price ≥ target; Neither → still open at 15:55
export async function runTimeMachine(
  symbol: string, entry: number, stop: number, target: number,
): Promise<TimeMachineResult> {
  const bars = await cached(`bars60d:${symbol}`, 30 * 60_000, () => fetch5m(symbol, "60d"));
  if (!bars.length) return { replays: 0, targetHit: 0, stopHit: 0, neither: 0, winRate: null, targetPct: 0, stopPct: 0, neitherPct: 0, sessionsUsed: 0, note: "No historical data available." };

  // Split into full trading sessions
  const dayMap = new Map<string, Bar[]>();
  for (const b of bars) {
    if (etMins(b.t) < OPEN || etMins(b.t) >= CLOSE) continue;
    const d = etDateStr(b.t);
    if (!dayMap.has(d)) dayMap.set(d, []);
    dayMap.get(d)!.push(b);
  }
  const sessions: Bar[][] = [];
  for (const [, day] of dayMap) {
    const sess = day.sort((a, b) => a.t - b.t);
    if (sess.length >= 65) sessions.push(sess); // require mostly-complete session
  }
  if (sessions.length < 10) return { replays: 0, targetHit: 0, stopHit: 0, neither: 0, winRate: null, targetPct: 0, stopPct: 0, neitherPct: 0, sessionsUsed: sessions.length, note: `Only ${sessions.length} complete sessions in history — not enough for a reliable estimate.` };

  // Build pool: pool[slot] = array of close/prevClose ratios across all past sessions
  const pool: number[][] = Array.from({ length: SESSION_BARS }, () => []);
  for (const sess of sessions) {
    for (let i = 1; i < sess.length && i < SESSION_BARS; i++) {
      const ratio = sess[i].c / sess[i - 1].c;
      if (isFinite(ratio) && ratio > 0.5 && ratio < 2) pool[i].push(ratio);
    }
  }

  // Simple deterministic pseudo-random (same seed = same result, matches timemachine --seed 19)
  let seed = 19;
  function rand(): number {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return ((seed >>> 0) / 0xffffffff);
  }

  const startSlot = OR_BARS + 1;  // enter after the opening range (slot 4 = 9:50)
  const flatBySlot = Math.floor((FLAT_BY - OPEN) / 5); // 15:55 → slot 77

  let targetHit = 0, stopHit = 0, neither = 0;
  for (let r = 0; r < REPLAYS; r++) {
    let price = entry;
    let outcome = "neither";
    for (let slot = startSlot; slot <= flatBySlot; slot++) {
      const p = pool[slot];
      if (!p.length) continue;
      price *= p[Math.floor(rand() * p.length)];
      if (price <= stop)   { outcome = "stop";   break; }
      if (price >= target) { outcome = "target"; break; }
    }
    if (outcome === "target") targetHit++;
    else if (outcome === "stop") stopHit++;
    else neither++;
  }

  const decided = targetHit + stopHit;
  const winRate = decided > 0 ? Math.round(targetHit / decided * 100) / 100 : null;
  const neitherPct = Math.round(neither / REPLAYS * 100);
  const note = neitherPct > 40
    ? `${neitherPct}% of replays were still open at 15:55 — wide setup, consider a tighter stop.`
    : winRate !== null && winRate >= 0.6
    ? `Historical win rate is ${Math.round(winRate * 100)}% when a decision is reached.`
    : "";

  return { replays: REPLAYS, targetHit, stopHit, neither, winRate, targetPct: Math.round(targetHit / REPLAYS * 100), stopPct: Math.round(stopHit / REPLAYS * 100), neitherPct, sessionsUsed: sessions.length, note };
}

// ---------------------------------------------------------------- main entry point
export async function getDayTradeSetup(symbol: string): Promise<DayTradeSetup> {
  const sym = symbol.trim().toUpperCase();
  const nowMs = Date.now();
  const today = etDateStr(nowMs);

  // 5-min bars for today (5-min cache for waiting/forming; longer for triggered)
  const bars = await cached(`bars1d:${sym}:${today}`, 5 * 60_000, () => fetch5m(sym, "1d"));
  const orb = detectORB(bars, nowMs);

  let exitPlan: ExitPlan | null = null;
  if (orb.orbHigh != null && orb.orbLow != null) {
    const entry = orb.triggerPrice ?? orb.orbHigh; // hypothetical entry at orb_high if not yet triggered
    exitPlan = computeExitPlan(entry, orb.orbHigh, orb.orbLow);
  }

  // Congress PTR link — House Clerk public index (no auth required, free public data).
  const year = toET(nowMs).getFullYear();
  const congressLink = `https://disclosures-clerk.house.gov/public_disc/financial-pdfs/${year}FD.zip`;

  return {
    symbol: sym,
    orb,
    exitPlan,
    timeMachine: null,  // fetched separately via /api/timemachine (too slow for inline)
    congressLink,
    congressSearchUrl: `https://disclosures.house.gov/FinancialDisclosure/FinancialDisclosures`,
    asOf: new Date(nowMs).toISOString(),
    disclaimer: "Educational only — not financial advice. Day trading carries significant risk. No orders are placed.",
  };
}
