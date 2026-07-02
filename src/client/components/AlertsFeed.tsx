import { useEffect, useRef, useState } from "react";
import { api, type Alert } from "../lib/api";
import { timeAgo } from "../lib/format";

const sevColor: Record<string, string> = {
  positive: "#34d399",
  warning: "#f87171",
  info: "#60a5fa",
};

// Header bell with unread badge + dropdown panel. Surfaces watchlist-monitoring
// alerts (rating changes, price levels hit, valuation flips, big moves).
export default function AlertsFeed({ onSelectSymbol }: { onSelectSymbol: (s: string) => void }) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  const load = () => {
    api.alerts().then((r) => { setAlerts(r.alerts); setUnread(r.unread); }).catch(() => {});
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000); // refresh unread count each minute
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      api.markAlertsRead().then(() => setUnread(0)).catch(() => {});
    }
  }

  async function refresh() {
    setRunning(true);
    try {
      await api.runMonitor();
      load();
    } finally {
      setRunning(false);
    }
  }

  async function sendTest() {
    setTesting(true);
    setTestMsg("");
    try {
      const r = await api.testEmail();
      setTestMsg(r.sent ? "✓ Test email sent — check your inbox (and spam folder)." : `Couldn't send: ${r.reason || "email not configured"}`);
    } catch {
      setTestMsg("Couldn't send the test email.");
    } finally {
      setTesting(false);
      setTimeout(() => setTestMsg(""), 8000);
    }
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={toggle}
        className="relative grid place-items-center w-9 h-9 rounded-lg hover:bg-white/10 transition"
        title="Watchlist alerts"
      >
        <span className="text-lg">🔔</span>
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold grid place-items-center">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 max-h-[70vh] overflow-y-auto card p-0 z-50 fade-up">
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-white/8 sticky top-0 bg-slate-900/95 backdrop-blur">
            <span className="text-sm font-semibold">Watchlist alerts</span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={sendTest}
                disabled={testing}
                className="text-[11px] px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 transition disabled:opacity-50"
                title="Send a test email to confirm alerts are working"
              >
                {testing ? "Sending…" : "✉ Test"}
              </button>
              <button
                onClick={refresh}
                disabled={running}
                className="text-[11px] px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 transition disabled:opacity-50"
              >
                {running ? "Checking…" : "↻ Check now"}
              </button>
            </div>
          </div>
          {testMsg && (
            <div className="px-3 py-1.5 text-[11px] border-b border-white/8" style={{ color: testMsg.startsWith("✓") ? "#34d399" : "#fbbf24" }}>
              {testMsg}
            </div>
          )}

          {alerts.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500 leading-relaxed">
              No alerts yet. FinAgent checks your watchlist daily and flags rating changes, price levels hit,
              valuation shifts, and big moves. Add holdings, then tap "Check now."
            </div>
          ) : (
            <ul>
              {alerts.map((a) => (
                <li key={a.id}>
                  <button
                    onClick={() => { onSelectSymbol(a.symbol); setOpen(false); }}
                    className={`w-full text-left px-3 py-2.5 border-b border-white/5 hover:bg-white/5 transition ${a.read ? "opacity-70" : ""}`}
                  >
                    <div className="flex items-start gap-2">
                      <span className="mt-1 w-1.5 h-1.5 rounded-full shrink-0" style={{ background: sevColor[a.severity] ?? "#60a5fa" }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-200">{a.title}</div>
                        <div className="text-[11px] text-slate-400 leading-snug">{a.detail}</div>
                        <div className="text-[10px] text-slate-600 mt-0.5">{timeAgo(a.created_at)}</div>
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
