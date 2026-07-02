import { useState } from "react";
import { api, type FilingsResult } from "../lib/api";
import { timeAgo } from "../lib/format";

const toneColor: Record<string, string> = {
  confident: "#34d399",
  steady: "#60a5fa",
  cautious: "#fbbf24",
  defensive: "#f87171",
  "n/a": "#9aa7b8",
};

// SEC filings intelligence. The AI summary is a heavy LLM call, so it's loaded
// on demand (button) rather than on every symbol select.
export default function FilingsCard({ symbol }: { symbol: string | null }) {
  const [data, setData] = useState<FilingsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [forSym, setForSym] = useState<string | null>(null);

  if (!symbol) return null;

  // Reset when the symbol changes.
  if (forSym && forSym !== symbol && !loading) {
    setData(null);
    setError("");
    setForSym(null);
  }

  async function analyze() {
    if (!symbol) return;
    setLoading(true);
    setError("");
    setForSym(symbol);
    try {
      setData(await api.filings(symbol));
    } catch (e: any) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="card p-4 fade-up">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold flex items-center gap-2">📄 Filings &amp; earnings</h3>
        {data?.covered && data.tone !== "n/a" && (
          <span className="chip" style={{ background: `${toneColor[data.tone] ?? "#9aa7b8"}1a`, color: toneColor[data.tone] ?? "#9aa7b8" }}>
            tone: {data.tone}
          </span>
        )}
      </div>

      {!data && !loading && !error && (
        <div>
          <p className="text-xs text-slate-400 leading-relaxed mb-3">
            Read the latest 10-K / 10-Q the way an analyst would — what changed, management's tone, and the key
            risks, in plain English.
          </p>
          <button
            onClick={analyze}
            className="w-full rounded-lg bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 transition py-2 text-sm font-semibold"
          >
            Analyze latest filing →
          </button>
        </div>
      )}

      {loading && (
        <div className="py-4 text-center">
          <div className="inline-block w-5 h-5 border-2 border-sky-400/30 border-t-sky-400 rounded-full animate-spin mb-2" />
          <p className="text-xs text-slate-400">Reading the filing &amp; summarizing… (~10–20s)</p>
        </div>
      )}

      {error && (
        <div className="text-xs text-rose-400">
          {error.includes("US SEC") || error.includes("not a US") ? "Filings cover US-listed companies only." : `Couldn't load filing: ${error}`}
        </div>
      )}

      {data && !loading && (
        <div className="space-y-3">
          {data.covered && (
            <>
              <div className="text-[11px] text-slate-500">
                Analyzed: {data.analyzedForm} filed {data.analyzedDate}
              </div>
              <FilingSummary text={data.summary} />
            </>
          )}
          {!data.covered && (
            <p className="text-xs text-slate-400">Latest filings are listed below — no AI summary could be generated.</p>
          )}

          {/* recent filings list */}
          {data.filings.length > 0 && (
            <div className="pt-2 border-t border-white/8">
              <div className="text-[11px] text-slate-400 font-semibold mb-1.5">Recent filings</div>
              <ul className="space-y-1">
                {data.filings.map((f, i) => (
                  <li key={i}>
                    <a
                      href={f.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between text-[11px] hover:bg-white/5 rounded px-1.5 py-1 -mx-1"
                    >
                      <span className="flex items-center gap-2">
                        <span className="font-semibold text-slate-300 w-14">{f.form}</span>
                        <span className="text-slate-500 truncate max-w-[150px]">{f.description}</span>
                      </span>
                      <span className="text-slate-600">{f.filingDate ? timeAgo(Date.parse(f.filingDate)) : ""}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-[10px] text-slate-600 pt-2 border-t border-white/8">
            AI summary of {data.source} filings. Educational only — not financial advice.
          </p>
        </div>
      )}
    </div>
  );
}

// Lightweight markdown renderer for the summary (**bold**, ## headers, bullets).
function FilingSummary({ text }: { text: string }) {
  const lines = text.split("\n").filter((l) => l.trim());
  return (
    <div className="space-y-1.5 text-xs leading-relaxed">
      {lines.map((line, i) => {
        const t = line.trim();
        const header = t.match(/^\*\*(.+?)\*\*:?\s*$/);
        if (header) {
          return (
            <div key={i} className="font-semibold text-sky-300 mt-2">
              {header[1]}
            </div>
          );
        }
        const bullet = /^[-*•]\s+/.test(t);
        const clean = t.replace(/^[-*•]\s+/, "");
        const parts = clean.split(/(\*\*[^*]+\*\*)/g).map((p, j) =>
          p.startsWith("**") && p.endsWith("**") ? <strong key={j} className="text-slate-200">{p.slice(2, -2)}</strong> : <span key={j}>{p}</span>,
        );
        return (
          <div key={i} className={bullet ? "flex gap-2 text-slate-300" : "text-slate-300"}>
            {bullet && <span className="text-sky-400 shrink-0">•</span>}
            <span>{parts}</span>
          </div>
        );
      })}
    </div>
  );
}
