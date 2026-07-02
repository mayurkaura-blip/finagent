import type { WatchRow } from "../lib/api";
import { pct, changeColor, stanceColor, assetColor, fmt } from "../lib/format";

// Multi-asset watchlist rail with per-item price + stance chips.
export default function Watchlist({
  rows,
  onSelect,
  onRemove,
  loading,
}: {
  rows: WatchRow[];
  onSelect: (sym: string) => void;
  onRemove: (sym: string) => void;
  loading: boolean;
}) {
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs uppercase tracking-wide text-slate-400 font-semibold">Watchlist</h3>
        {loading && <span className="text-[10px] text-sky-400 blink">updating…</span>}
      </div>

      {rows.length === 0 ? (
        <p className="text-xs text-slate-500 leading-relaxed">
          Empty. Search a symbol and tap <span className="text-sky-300">+ Watchlist</span>, or ask the agent to track names for you.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((w) => (
            <li key={w.symbol} className="group">
              <button
                onClick={() => onSelect(w.symbol)}
                className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg bg-white/4 hover:bg-white/8 border border-white/6 transition text-left"
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="font-semibold text-sm">{w.symbol}</span>
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: assetColor[w.asset_type] ?? "#64748b" }} />
                  </span>
                  {w.stance && (
                    <span className="text-[10px] font-medium" style={{ color: stanceColor[w.stance] ?? "#94a3b8" }}>
                      {w.stance}
                    </span>
                  )}
                </span>
                <span className="text-right flex items-center gap-2">
                  {w.error ? (
                    <span className="text-[10px] text-slate-500">n/a</span>
                  ) : w.price != null ? (
                    <span>
                      <span className="block text-xs font-semibold tabular-nums">${fmt(w.price)}</span>
                      <span className="block text-[10px] tabular-nums" style={{ color: changeColor(w.changePct) }}>
                        {pct(w.changePct)}
                      </span>
                    </span>
                  ) : null}
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(w.symbol);
                    }}
                    className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-400 transition text-xs px-1 cursor-pointer"
                    title="Remove"
                  >
                    ✕
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
