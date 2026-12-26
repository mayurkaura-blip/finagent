import type { MacroSnapshot } from "../lib/api";
import { fmt } from "../lib/format";

// Live macro backdrop from FRED. Renders nothing until FRED_API_KEY is set.
export default function MacroCard({ data }: { data: MacroSnapshot | null }) {
  if (!data?.available) return null;
  const rows = data.series.filter((s) => s.value != null);
  if (!rows.length) return null;

  return (
    <div className="card p-4 fade-up text-left">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold flex items-center gap-2">🌐 Macro backdrop</h3>
        <span className="text-[10px] text-slate-500">FRED</span>
      </div>
      <ul className="space-y-1 mb-3">
        {rows.map((s) => (
          <li key={s.id} className="flex items-center justify-between text-xs">
            <span className="text-slate-400">{s.label}</span>
            <span className="font-semibold tabular-nums">
              {fmt(s.value, 2)}{s.unit === "%" ? "%" : ""}
            </span>
          </li>
        ))}
      </ul>
      {data.regime && <p className="text-xs text-slate-300 leading-relaxed">{data.regime}</p>}
      <p className="text-[10px] text-slate-600 mt-2">Latest observations · Source: {data.source}. Educational only — not financial advice.</p>
    </div>
  );
}
