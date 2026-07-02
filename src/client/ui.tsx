import type { ReactNode } from "react";
import type { Analysis, AssetType, FearGreed } from "./api";
import { fmt } from "./api";

export const ORANGE = "#f6821f";

export function Logo({ small }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2 select-none">
      <div
        className="grid place-items-center rounded-lg font-black text-black"
        style={{
          width: small ? 26 : 32,
          height: small ? 26 : 32,
          background: `linear-gradient(135deg, ${ORANGE}, #fbb040)`,
        }}
      >
        ₣
      </div>
      <span className={small ? "text-base font-semibold" : "text-lg font-semibold"}>
        Fin<span style={{ color: ORANGE }}>Agent</span>
      </span>
    </div>
  );
}

const ASSET_STYLE: Record<AssetType, { label: string; cls: string }> = {
  equity: { label: "Stock", cls: "bg-sky-500/15 text-sky-300 ring-sky-500/30" },
  etf: { label: "ETF", cls: "bg-indigo-500/15 text-indigo-300 ring-indigo-500/30" },
  crypto: { label: "Crypto", cls: "bg-amber-500/15 text-amber-300 ring-amber-500/30" },
  commodity: { label: "Metal", cls: "bg-yellow-500/15 text-yellow-200 ring-yellow-500/30" },
  index: { label: "Index", cls: "bg-fuchsia-500/15 text-fuchsia-300 ring-fuchsia-500/30" },
  sector: { label: "Sector", cls: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30" },
};

export function AssetBadge({ type }: { type: AssetType }) {
  const s = ASSET_STYLE[type] ?? ASSET_STYLE.equity;
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ${s.cls}`}>
      {s.label}
    </span>
  );
}

const STANCE_STYLE: Record<string, string> = {
  accumulate: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40",
  hold: "bg-sky-500/15 text-sky-300 ring-sky-500/40",
  watch: "bg-slate-500/15 text-slate-300 ring-slate-500/40",
  reduce: "bg-orange-500/15 text-orange-300 ring-orange-500/40",
  avoid: "bg-rose-500/15 text-rose-300 ring-rose-500/40",
};

export function StanceBadge({ stance, conviction }: { stance: string; conviction?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-bold uppercase tracking-wide ring-1 ${
        STANCE_STYLE[stance] ?? STANCE_STYLE.watch
      }`}
    >
      {stance}
      {conviction && <span className="font-medium opacity-70">· {conviction}</span>}
    </span>
  );
}

// Semicircular Fear & Greed gauge.
export function FearGauge({ fg, size = 132 }: { fg: FearGreed; size?: number }) {
  const v = Math.max(0, Math.min(100, fg.value));
  const angle = -90 + (v / 100) * 180;
  const r = size / 2 - 10;
  const cx = size / 2;
  const cy = size / 2;
  const arc = (from: number, to: number, color: string) => {
    const a0 = (-90 + (from / 100) * 180) * (Math.PI / 180);
    const a1 = (-90 + (to / 100) * 180) * (Math.PI / 180);
    const x0 = cx + r * Math.cos(a0);
    const y0 = cy + r * Math.sin(a0);
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    return (
      <path
        d={`M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}`}
        stroke={color}
        strokeWidth={9}
        fill="none"
        strokeLinecap="round"
      />
    );
  };
  const needleColor =
    v < 25 ? "#f43f5e" : v < 45 ? "#fb923c" : v < 55 ? "#eab308" : v < 75 ? "#a3e635" : "#22c55e";
  return (
    <div className="flex flex-col items-center">
      <svg width={size} height={size / 2 + 14} viewBox={`0 0 ${size} ${size / 2 + 14}`}>
        {arc(0, 25, "#f43f5e")}
        {arc(25, 45, "#fb923c")}
        {arc(45, 55, "#eab308")}
        {arc(55, 75, "#a3e635")}
        {arc(75, 100, "#22c55e")}
        <line
          x1={cx}
          y1={cy}
          x2={cx + (r - 6) * Math.cos(angle * (Math.PI / 180))}
          y2={cy + (r - 6) * Math.sin(angle * (Math.PI / 180))}
          stroke="#e5e7eb"
          strokeWidth={2.5}
          strokeLinecap="round"
        />
        <circle cx={cx} cy={cy} r={4} fill="#e5e7eb" />
      </svg>
      <div className="-mt-1 text-center">
        <div className="text-2xl font-bold tnum" style={{ color: needleColor }}>
          {v}
        </div>
        <div className="text-[11px] text-slate-400">{fg.classification}</div>
      </div>
    </div>
  );
}

export function Sparkline({ data, height = 40 }: { data: number[]; height?: number }) {
  if (!data || data.length < 2) return null;
  const w = 220;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((d, i) => {
    const x = (i / (data.length - 1)) * w;
    const y = height - ((d - min) / span) * (height - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const up = data[data.length - 1] >= data[0];
  const color = up ? "#22c55e" : "#f43f5e";
  return (
    <svg width="100%" viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="block">
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth={1.6} />
    </svg>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg bg-white/[0.03] px-3 py-2 ring-1 ring-white/5">
      <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className="tnum text-sm font-semibold text-slate-200">{value}</div>
    </div>
  );
}

export function AnalysisCard({ a }: { a: Analysis }) {
  const up = a.quote.changePct >= 0;
  const t = a.technicals;
  const lt = a.targets.longTerm;
  const st = a.targets.shortTerm;
  return (
    <div className="fa-fade space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold">{a.quote.symbol}</span>
            <AssetBadge type={a.quote.assetType} />
          </div>
          <div className="max-w-[200px] truncate text-xs text-slate-400">{a.quote.name}</div>
        </div>
        <div className="text-right">
          <div className="tnum text-lg font-bold">{fmt(a.quote.price)}</div>
          <div className={`tnum text-xs font-semibold ${up ? "text-emerald-400" : "text-rose-400"}`}>
            {up ? "▲" : "▼"} {fmt(Math.abs(a.quote.changePct))}%
          </div>
        </div>
      </div>

      {a.spark && a.spark.length > 1 && (
        <div className="rounded-lg bg-white/[0.02] p-2 ring-1 ring-white/5">
          <Sparkline data={a.spark} />
          <div className="mt-1 text-[10px] text-slate-500">~90-session trend · {a.quote.source}</div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <StanceBadge stance={a.targets.stance} conviction={a.targets.conviction} />
        <span className="text-[10px] text-slate-500">
          as of {new Date(a.targets.asOf).toLocaleDateString()}
        </span>
      </div>

      <div>
        <div className="mb-1.5 text-xs font-semibold text-slate-300">📈 Long-term (value / macro)</div>
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Fair value" value={`${fmt(lt.fairValueLow)}–${fmt(lt.fairValueHigh)}`} />
          <Stat label="Buy below" value={fmt(lt.buyBelow)} />
          <Stat label="Trend" value={t.trend} />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{lt.rationale}</p>
      </div>

      <div>
        <div className="mb-1.5 text-xs font-semibold text-slate-300">⚡ Short-term (technical)</div>
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Entry" value={fmt(st.entry)} />
          <Stat label="Stop" value={fmt(st.stop)} />
          <Stat label="Target" value={fmt(st.target)} />
        </div>
        <div className="mt-2 grid grid-cols-4 gap-2">
          <Stat label="RSI 14" value={fmt(t.rsi14, 0)} />
          <Stat label="SMA 50" value={fmt(t.sma50)} />
          <Stat label="SMA 200" value={fmt(t.sma200)} />
          <Stat label="ATR" value={fmt(t.atr14)} />
        </div>
      </div>

      {a.signals.length > 0 && (
        <div>
          <div className="mb-1.5 text-xs font-semibold text-slate-300">🔎 Signals</div>
          <ul className="space-y-1">
            {a.signals.map((s, i) => (
              <li key={i} className="flex gap-2 text-[11px] text-slate-400">
                <span style={{ color: ORANGE }}>•</span>
                <span>{s}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Minimal inline markdown: **bold**, _italic_, `code`.
function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*|_([^_]+)_|`([^`]+)`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[2] !== undefined) nodes.push(<strong key={i++}>{m[2]}</strong>);
    else if (m[3] !== undefined) nodes.push(<em key={i++} className="text-slate-300">{m[3]}</em>);
    else if (m[4] !== undefined)
      nodes.push(
        <code key={i++} className="rounded bg-white/10 px-1 py-0.5 text-[11px] tnum">
          {m[4]}
        </code>,
      );
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function RichText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        const bullet = /^[-•]\s+/.test(trimmed);
        return (
          <div key={i} className={bullet ? "flex gap-2 pl-1" : ""}>
            {bullet && <span style={{ color: ORANGE }}>•</span>}
            <span>{renderInline(bullet ? trimmed.replace(/^[-•]\s+/, "") : line)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs text-slate-400">
      <span
        className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-600"
        style={{ borderTopColor: ORANGE }}
      />
      {label}
    </div>
  );
}
