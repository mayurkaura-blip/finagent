// Deterministic technical indicators computed from daily candles.
import type { Candle, Technicals } from "./types";

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

function ema(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function rsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function macd(closes: number[]): { macd: number | null; signal: number | null } {
  if (closes.length < 35) return { macd: null, signal: null };
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const macdLine: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    macdLine.push(ema12[i] - ema26[i]);
  }
  const signalLine = ema(macdLine.slice(-35), 9);
  return { macd: macdLine.at(-1) ?? null, signal: signalLine.at(-1) ?? null };
}

function atr(candles: Candle[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      c.h - c.l,
      Math.abs(c.h - prev.c),
      Math.abs(c.l - prev.c),
    );
    trs.push(tr);
  }
  return sma(trs, period);
}

export function computeTechnicals(candles: Candle[]): Technicals {
  const closes = candles.map((c) => c.c);
  const sma50 = sma(closes, 50);
  const sma200 = sma(closes, 200);
  const last = closes.at(-1) ?? 0;
  const m = macd(closes);

  // Support/resistance from the last ~60 sessions.
  const window = candles.slice(-60);
  const support = window.length ? Math.min(...window.map((c) => c.l)) : null;
  const resistance = window.length ? Math.max(...window.map((c) => c.h)) : null;

  // 52-week range.
  const yr = candles.slice(-252);
  const high52w = yr.length ? Math.max(...yr.map((c) => c.h)) : null;
  const low52w = yr.length ? Math.min(...yr.map((c) => c.l)) : null;

  let trend: Technicals["trend"] = "sideways";
  if (sma50 != null && sma200 != null) {
    if (last > sma50 && sma50 > sma200) trend = "up";
    else if (last < sma50 && sma50 < sma200) trend = "down";
  } else if (sma50 != null) {
    trend = last > sma50 ? "up" : "down";
  }

  return {
    sma50,
    sma200,
    rsi14: rsi(closes),
    macd: m.macd,
    macdSignal: m.signal,
    atr14: atr(candles),
    support,
    resistance,
    trend,
    high52w,
    low52w,
  };
}
