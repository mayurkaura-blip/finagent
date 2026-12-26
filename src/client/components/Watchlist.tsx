import { useState } from "react";
import type { WatchRow } from "../lib/api";
import { pct, changeColor, stanceColor, assetColor, fmt, daysUntil } from "../lib/format";

// Compact "earnings in N days" badge; highlighted inside a week.
function EarningsBadge({ iso, estimate }: { iso: string; estimate?: boolean }) {
  const d = daysUntil(iso);
  if (d < 0 || d > 45) return null;
  const date = new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return (
    <span
      className={`text-[10px] font-medium ${d <= 7 ? "text-amber-300" : "text-slate-500"}`}
      title={`Earnings ${date}${estimate ? " (estimated)" : ""}`}
    >
      📅 {d <= 0 ? "today" : `${d}d`}
    </span>
  );
}

// Multi-asset watchlist rail with per-item price, stance, and a user-set price
// target. When the price crosses a target, the daily monitor emails an alert.
export default function Watchlist({
  rows,
  onSelect,
  onRemove,
  onSetTarget,
  loading,
}: {
  rows: WatchRow[];
  onSelect: (sym: string) => void;
  onRemove: (sym: string) => void;
  onSetTarget: (sym: string, target: number | null) => void;
  loading: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  function startEdit(w: WatchRow, e: React.MouseEvent) {
    e.stopPropagation();
    setEditing(w.symbol);
    setDraft(w.target_price != null ? String(w.target_price) : "");
  }
  function commit(sym: string) {
    const v = draft.trim();
    onSetTarget(sym, v === "" ? null : Number(v));
    setEditing(null);
    setDraft("");
  }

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
              <div className="rounded-lg bg-white/4 hover:bg-white/8 border border-white/6 transition">
                <button
                  onClick={() => onSelect(w.symbol)}
                  className="w-full flex items-center justify-between px-2.5 py-2 text-left"
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="font-semibold text-sm">{w.symbol}</span>
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: assetColor[w.asset_type] ?? "#64748b" }} />
                      {w.earnings_next && <EarningsBadge iso={w.earnings_next} estimate={w.earnings_estimate} />}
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

                {/* target price row */}
                <div className="px-2.5 pb-1.5 -mt-0.5">
                  {editing === w.symbol ? (
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <span className="text-[10px] text-slate-500">🎯 $</span>
                      <input
                        autoFocus
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commit(w.symbol);
                          if (e.key === "Escape") { setEditing(null); setDraft(""); }
                        }}
                        inputMode="decimal"
                        placeholder="target price"
                        className="w-20 bg-white/5 border border-white/10 rounded px-1.5 py-0.5 text-[11px] tabular-nums outline-none focus:border-sky-400/50"
                      />
                      <button onClick={() => commit(w.symbol)} className="text-[10px] text-sky-400 px-1 hover:text-sky-300">save</button>
                      <button onClick={() => { setEditing(null); setDraft(""); }} className="text-[10px] text-slate-500 hover:text-slate-300">esc</button>
                    </div>
                  ) : w.target_price != null ? (
                    <button
                      onClick={(e) => startEdit(w, e)}
                      className="flex items-center gap-1 text-[10px] text-amber-300/90 hover:text-amber-200"
                      title="Edit price alert"
                    >
                      🎯 target ${fmt(w.target_price)}
                      {w.price != null && (
                        <span className="text-slate-500">
                          ({w.price >= w.target_price ? "▲" : "▼"} {fmt(Math.abs(((w.price - w.target_price) / w.target_price) * 100), 0)}%)
                        </span>
                      )}
                    </button>
                  ) : (
                    <button
                      onClick={(e) => startEdit(w, e)}
                      className="text-[10px] text-slate-500 hover:text-amber-300 opacity-0 group-hover:opacity-100 transition"
                      title="Set a price alert"
                    >
                      🎯 set price alert
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
