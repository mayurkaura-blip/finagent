import type { FearGreed } from "../lib/api";

function color(v: number): string {
  if (v < 25) return "#f87171"; // extreme fear
  if (v < 45) return "#fb923c"; // fear
  if (v < 55) return "#fbbf24"; // neutral
  if (v < 75) return "#a3e635"; // greed
  return "#34d399"; // extreme greed
}

// Compact semicircular gauge for the crypto Fear & Greed index.
export default function FearGreedGauge({ fg, compact = false }: { fg: FearGreed | null; compact?: boolean }) {
  const v = fg?.value ?? 50;
  const c = color(v);
  const size = compact ? 116 : 168;

  return (
    <div className="flex flex-col items-center" title={fg ? `${fg.classification} — as of ${new Date(fg.asOf).toLocaleDateString()} (${fg.source})` : ""}>
      <svg viewBox="0 0 200 120" width={size} height={size * 0.6}>
        <path d="M20 105 A85 85 0 0 1 180 105" fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="14" strokeLinecap="round" pathLength={100} />
        <path
          d="M20 105 A85 85 0 0 1 180 105"
          fill="none"
          stroke={c}
          strokeWidth="14"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${v} 100`}
          style={{ transition: "stroke-dasharray 0.6s ease, stroke 0.6s ease" }}
        />
        <text x="100" y="92" textAnchor="middle" fontSize="38" fontWeight="700" fill={c}>
          {fg ? v : "—"}
        </text>
      </svg>
      <div className="text-center -mt-1">
        <div className="text-xs font-semibold" style={{ color: c }}>
          {fg?.classification ?? "Loading…"}
        </div>
        {!compact && <div className="text-[10px] text-slate-500">Crypto Fear &amp; Greed</div>}
      </div>
    </div>
  );
}
