import { useState } from "react";
import { api, type DayTradeSetup, type TimeMachineResult } from "../lib/api";
import { fmt } from "../lib/format";

// Status badge config
const STATUS_CONFIG: Record<string, { color: string; bg: string; label: string; emoji: string }> = {
  triggered:      { color: "#34d399", bg: "#34d39914", label: "TRIGGERED",    emoji: "⚡" },
  waiting:        { color: "#fbbf24", bg: "#fbbf2414", label: "WATCHING",     emoji: "👁" },
  forming:        { color: "#60a5fa", bg: "#60a5fa14", label: "RANGE FORMING",emoji: "📐" },
  "pre-open":     { color: "#9aa7b8", bg: "#9aa7b814", label: "PRE-MARKET",   emoji: "🌅" },
  expired:        { color: "#6b7280", bg: "#6b728014", label: "EXPIRED",      emoji: "⏰" },
  "market-closed":{ color: "#6b7280", bg: "#6b728014", label: "MARKET CLOSED",emoji: "🔒" },
  "no-data":      { color: "#6b7280", bg: "#6b728014", label: "NO DATA",      emoji: "—" },
};

function WinBar({ pct, color, label }: { pct: number; color: string; label: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="w-16 text-slate-400 shrink-0">{label}</span>
      <div className="flex-1 h-2 bg-white/5 rounded-full overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${Math.max(2, pct)}%`, background: color }} />
      </div>
      <span className="w-8 text-right tabular-nums" style={{ color }}>{pct}%</span>
    </div>
  );
}

export default function DayTradeCard({ data, loading }: { data: DayTradeSetup | null; loading: boolean }) {
  const [tm, setTm] = useState<TimeMachineResult | null>(null);
  const [tmLoading, setTmLoading] = useState(false);
  const [tmRan, setTmRan] = useState(false);

  if (loading) {
    return (
      <div className="card p-5 animate-pulse">
        <div className="h-5 w-32 bg-white/10 rounded mb-3" />
        <div className="h-16 bg-white/5 rounded-xl mb-3" />
        <div className="space-y-2">
          <div className="h-8 bg-white/5 rounded-lg" />
          <div className="h-8 bg-white/5 rounded-lg" />
        </div>
      </div>
    );
  }
  if (!data) return null;

  // Don't render for assets that have no intraday ORB concept (crypto/commodities)
  if (data.orb.status === "no-data" && !data.exitPlan) return null;

  const { orb, exitPlan } = data;
  const sc = STATUS_CONFIG[orb.status] ?? STATUS_CONFIG["no-data"];

  async function runTimeMachine() {
    if (!exitPlan || tmLoading) return;
    setTmLoading(true);
    setTmRan(true);
    try {
      const result = await api.timeMachine(data!.symbol, exitPlan.entry, exitPlan.stop, exitPlan.target);
      setTm(result);
    } catch {
      setTm(null);
    } finally {
      setTmLoading(false);
    }
  }

  return (
    <div className="card p-4 fade-up">
      {/* header */}
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold flex items-center gap-1.5">
          ⚡ Day Trade Setup
        </h3>
        <span className="text-[10px] text-slate-500">ORB · 15-min range</span>
      </div>

      {/* status badge */}
      <div
        className="flex items-center gap-2.5 px-3 py-2 rounded-xl mb-3 ring-1"
        style={{ background: sc.bg, borderColor: sc.color + "40" }}
      >
        <span className="text-base">{sc.emoji}</span>
        <div className="flex-1 min-w-0">
          <div className="text-xs font-bold" style={{ color: sc.color }}>{sc.label}</div>
          {orb.status === "triggered" && orb.triggerPrice && (
            <div className="text-[11px] text-slate-400">
              Broke out at <span className="tabular-nums font-semibold text-slate-200">${fmt(orb.triggerPrice)}</span>
              {orb.triggerTime && <span> · {orb.triggerTime}</span>}
            </div>
          )}
          {orb.status === "waiting" && orb.orbHigh && (
            <div className="text-[11px] text-slate-400">
              Watching for close above <span className="tabular-nums font-semibold text-slate-200">${fmt(orb.orbHigh)}</span>
            </div>
          )}
          {orb.status === "forming" && (
            <div className="text-[11px] text-slate-400">9:30–9:45 ET opening range is still building</div>
          )}
          {orb.status === "expired" && (
            <div className="text-[11px] text-slate-400">No breakout by 15:30 ET cutoff</div>
          )}
          {(orb.status === "market-closed" || orb.status === "pre-open") && (
            <div className="text-[11px] text-slate-400">Range detected after the open (9:30–9:45 ET)</div>
          )}
        </div>
        {orb.currentPrice && (
          <span className="text-sm font-bold tabular-nums shrink-0">${fmt(orb.currentPrice)}</span>
        )}
      </div>

      {/* ORB levels */}
      {orb.orbHigh != null && (
        <div className="grid grid-cols-3 gap-2 mb-3 text-center">
          {[
            { label: "OR High",  val: orb.orbHigh,  color: "#34d399" },
            { label: "OR Mid",   val: orb.orbMid,   color: "#9aa7b8" },
            { label: "OR Low",   val: orb.orbLow,   color: "#f87171" },
          ].map(({ label, val, color }) => (
            <div key={label} className="rounded-lg bg-white/5 py-1.5">
              <div className="text-[10px] text-slate-500">{label}</div>
              <div className="text-xs font-semibold tabular-nums" style={{ color }}>${fmt(val)}</div>
            </div>
          ))}
        </div>
      )}

      {/* Exit plan */}
      {exitPlan && (
        <div className="rounded-xl bg-white/5 border border-white/8 p-3 mb-3">
          <div className="text-[11px] text-slate-400 font-semibold mb-2">
            {orb.status === "triggered" ? "Live exit plan" : "Hypothetical plan (if triggered at OR High)"}
          </div>
          <div className="grid grid-cols-3 gap-2 text-center mb-1">
            <div className="rounded-lg bg-emerald-500/10 py-1.5">
              <div className="text-[10px] text-slate-500">Target 2R</div>
              <div className="text-xs font-bold text-emerald-400 tabular-nums">${fmt(exitPlan.target)}</div>
            </div>
            <div className="rounded-lg bg-white/5 py-1.5">
              <div className="text-[10px] text-slate-500">Entry</div>
              <div className="text-xs font-semibold tabular-nums">${fmt(exitPlan.entry)}</div>
            </div>
            <div className="rounded-lg bg-rose-500/10 py-1.5">
              <div className="text-[10px] text-slate-500">Stop</div>
              <div className="text-xs font-bold text-rose-400 tabular-nums">${fmt(exitPlan.stop)}</div>
            </div>
          </div>
          <div className="flex justify-between text-[10px] text-slate-500 px-1">
            <span>Risk ${fmt(exitPlan.risk)} · R/R {exitPlan.rewardRisk}:1</span>
            <span>Flat by {exitPlan.flatBy}</span>
          </div>
        </div>
      )}

      {/* Time Machine */}
      {exitPlan && (
        <div className="mb-3">
          {!tmRan && (
            <button
              onClick={runTimeMachine}
              className="w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-white/5 border border-white/10 hover:bg-white/10 transition text-sm font-semibold text-slate-300"
            >
              <span>🎲</span> Run Time Machine
              <span className="text-[10px] text-slate-500 font-normal">(~500 replays from 60d history)</span>
            </button>
          )}
          {tmLoading && (
            <div className="flex items-center justify-center gap-2 py-3 text-xs text-slate-400">
              <span className="inline-block h-4 w-4 rounded-full border-2 border-slate-600 border-t-emerald-400 animate-spin" />
              Simulating 500 replay scenarios from 60 days of history…
            </div>
          )}
          {tm && !tmLoading && (
            <div className="rounded-xl bg-white/5 border border-white/8 p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold text-slate-300">🎲 Time Machine ({tm.sessionsUsed} sessions)</span>
                {tm.winRate != null && (
                  <span className="text-[11px] font-bold text-emerald-400">{Math.round(tm.winRate * 100)}% win rate*</span>
                )}
              </div>
              <div className="space-y-1.5">
                <WinBar pct={tm.targetPct} color="#34d399" label="Hit target" />
                <WinBar pct={tm.stopPct}   color="#f87171" label="Hit stop" />
                <WinBar pct={tm.neitherPct} color="#6b7280" label="Neither" />
              </div>
              {tm.note && <p className="text-[10px] text-slate-500 mt-2 leading-snug">{tm.note}</p>}
              <p className="text-[9px] text-slate-600 mt-1.5">*win rate = target / (target + stop). Past simulations ≠ future results.</p>
            </div>
          )}
        </div>
      )}

      {/* Congress PTRs link */}
      <div className="flex items-center gap-2 text-[11px] text-slate-500">
        <span>🏛️</span>
        <a
          href={data.congressSearchUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-slate-300 transition underline"
        >
          House member financial disclosures (PTRs)
        </a>
        <span className="text-slate-600">· STOCK Act filings</span>
      </div>
    </div>
  );
}
