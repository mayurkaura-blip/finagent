// Small formatting + color helpers shared across components.

export function fmt(n: number | null | undefined, dp = 2): string {
  if (n == null || !isFinite(n)) return "—";
  if (Math.abs(n) >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

export function pct(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

export const stanceColor: Record<string, string> = {
  accumulate: "#34d399",
  hold: "#60a5fa",
  watch: "#fbbf24",
  reduce: "#fb923c",
  avoid: "#f87171",
};

export const assetColor: Record<string, string> = {
  equity: "#60a5fa",
  etf: "#a78bfa",
  crypto: "#f59e0b",
  commodity: "#fbbf24",
  index: "#34d399",
  sector: "#22d3ee",
};

export function changeColor(n: number | null | undefined): string {
  if (n == null) return "#9aa7b8";
  return n >= 0 ? "#34d399" : "#f87171";
}

export function convictionDots(c: string): number {
  return c === "high" ? 3 : c === "medium" ? 2 : 1;
}

export const sentimentColor: Record<string, string> = {
  positive: "#34d399",
  negative: "#f87171",
  neutral: "#9aa7b8",
};

export const gradeColor: Record<string, string> = {
  A: "#34d399",
  B: "#a3e635",
  C: "#fbbf24",
  D: "#fb923c",
  F: "#f87171",
  "N/A": "#9aa7b8",
};

export const valuationColor: Record<string, string> = {
  undervalued: "#34d399",
  "fairly valued": "#fbbf24",
  overvalued: "#f87171",
  unknown: "#9aa7b8",
};

export const checkColor: Record<string, string> = {
  pass: "#34d399",
  partial: "#fbbf24",
  fail: "#f87171",
};

// Large USD amounts → "$98.8B", "$1.2T", "$450M".
export function bigUSD(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "—";
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e12) return `${sign}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(0)}M`;
  return `${sign}$${a.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

// Whole days from now until an ISO date (negative = past).
export function daysUntil(iso: string): number {
  return Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000);
}

// Compact relative time, e.g. "3h ago", "2d ago".
export function timeAgo(ms: number): string {
  if (!ms || !isFinite(ms)) return "";
  const s = Math.max(1, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}
