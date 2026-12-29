import { useEffect, useRef, useState } from "react";
import type { ChatModel, CompareResult } from "../lib/api";
import ModelPicker from "./ModelPicker";

interface Msg {
  role: string;
  content: string;
}

const SUGGESTIONS = [
  "What's your long-term view?",
  "Is now a good entry?",
  "What are the risks?",
  "Compare value vs technicals",
];

// Conversational panel: streaming chat with a model selector, plus an A/B mode
// that runs the same prompt through two models side by side.
export default function ChatPanel({
  messages,
  streaming,
  busy,
  symbol,
  onSend,
  models,
  model,
  onModelChange,
  onCompare,
  compareResult,
  comparing,
  onClearCompare,
}: {
  messages: Msg[];
  streaming: string;
  busy: boolean;
  symbol: string | null;
  onSend: (text: string) => void;
  models: ChatModel[];
  model: string;
  onModelChange: (id: string) => void;
  onCompare: (text: string, pair: [string, string]) => void;
  compareResult: CompareResult | null;
  comparing: boolean;
  onClearCompare: () => void;
}) {
  const [input, setInput] = useState("");
  const [abMode, setAbMode] = useState(false);
  const [modelA, setModelA] = useState("@cf/moonshotai/kimi-k2.6");
  const [modelB, setModelB] = useState("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages, streaming, compareResult]);

  function submit() {
    const t = input.trim();
    if (!t || busy || comparing) return;
    if (abMode) {
      onCompare(t, [modelA, modelB]);
    } else {
      onSend(t);
    }
    setInput("");
  }

  const label = (id: string) => models.find((m) => m.id === id)?.label || id;
  const empty = messages.length === 0 && !streaming && !compareResult && !comparing;

  return (
    <div className="flex flex-col h-full">
      {/* header: model selector + A/B toggle */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/8">
        <div className="flex items-center gap-2">
          {!abMode && <ModelPicker models={models} value={model} onChange={onModelChange} />}
          {abMode && <span className="text-xs text-slate-400 font-semibold">⚖ A/B compare mode</span>}
        </div>
        <button
          onClick={() => { setAbMode((v) => !v); onClearCompare(); }}
          className={`text-xs px-2.5 py-1.5 rounded-lg border transition ${abMode ? "bg-sky-500/20 border-sky-500/40 text-sky-300" : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"}`}
          title="Run the same question through two models side by side"
        >
          ⚖ A/B
        </button>
      </div>

      <div ref={scroller} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {empty && (
          <div className="h-full flex flex-col items-center justify-center text-center fade-up">
            <div className="text-lg font-semibold mb-1">Ask FinAgent</div>
            <p className="text-sm text-slate-400 max-w-sm mb-4">
              {abMode ? (
                <>A/B mode: pick two models below, ask a question, and compare their answers side by side.</>
              ) : symbol ? (
                <>Context: <span className="text-sky-300 font-semibold">{symbol}</span>. Ask anything, or try:</>
              ) : (
                <>Pick a symbol above, then ask about value, technicals, entries, or risks.</>
              )}
            </p>
            {!abMode && (
              <div className="flex flex-wrap gap-2 justify-center max-w-md">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => onSend(s)} className="text-xs px-3 py-1.5 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 transition">
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* normal chat */}
        {!abMode && messages.map((m, i) => <Bubble key={i} role={m.role} content={m.content} />)}
        {!abMode && streaming && <Bubble role="assistant" content={streaming} streaming />}

        {/* A/B results */}
        {abMode && (comparing || compareResult) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 fade-up">
            <CompareColumn title={label(modelA)} side={compareResult?.a} loading={comparing} badge={models.find(m=>m.id===modelA)?.badge} />
            <CompareColumn title={label(modelB)} side={compareResult?.b} loading={comparing} badge={models.find(m=>m.id===modelB)?.badge} />
          </div>
        )}
      </div>

      <div className="p-3 border-t border-white/8">
        {abMode && (
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span className="text-[11px] text-slate-500">Model A</span>
            <ModelPicker models={models} value={modelA} onChange={setModelA} />
            <span className="text-[11px] text-slate-500">vs</span>
            <ModelPicker models={models} value={modelB} onChange={setModelB} />
          </div>
        )}
        <div className="flex items-end gap-2 bg-white/5 border border-white/10 rounded-2xl px-3 py-2 focus-within:border-sky-400/50 transition">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
            }}
            rows={1}
            placeholder={abMode ? "Ask a question to compare both models…" : symbol ? `Ask about ${symbol}…` : "Ask FinAgent anything…"}
            className="flex-1 bg-transparent outline-none text-sm resize-none max-h-32 py-1 placeholder:text-slate-500"
          />
          <button
            onClick={submit}
            disabled={busy || comparing || !input.trim()}
            className="shrink-0 h-8 w-8 rounded-xl bg-sky-500 text-white grid place-items-center disabled:opacity-40 hover:bg-sky-400 transition"
            title={abMode ? "Compare" : "Send"}
          >
            {busy || comparing ? <span className="blink">•</span> : abMode ? "⚖" : "↑"}
          </button>
        </div>
        <p className="text-[10px] text-slate-600 mt-1.5 text-center">
          {abMode ? "Both models see identical live data. " : ""}Educational information only — not financial advice. Verify independently.
        </p>
      </div>
    </div>
  );
}

function CompareColumn({ title, side, loading, badge }: { title: string; side?: { text: string; ms: number; error?: string }; loading: boolean; badge?: string }) {
  return (
    <div className="card p-3 flex flex-col">
      <div className="flex items-center gap-2 mb-2 pb-2 border-b border-white/8">
        <span className="font-semibold text-sm text-slate-100">{title}</span>
        {badge === "recommended" && <span className="text-[9px] px-1 rounded bg-emerald-500/20 text-emerald-300 font-semibold">REC</span>}
        {badge === "fallback" && <span className="text-[9px] px-1 rounded bg-sky-500/20 text-sky-300 font-semibold">FALLBACK</span>}
        {side && !loading && <span className="ml-auto text-[10px] text-slate-500">{(side.ms / 1000).toFixed(1)}s</span>}
      </div>
      {loading ? (
        <div className="flex items-center gap-2 text-xs text-slate-400 py-6 justify-center">
          <span className="inline-block h-4 w-4 rounded-full border-2 border-slate-600 border-t-sky-400 animate-spin" /> thinking…
        </div>
      ) : side ? (
        <>
          {side.error && <div className="text-[10px] text-amber-400 mb-1">⚠ {side.error}</div>}
          <div className="text-xs leading-relaxed text-slate-200"><Rich text={side.text} /></div>
        </>
      ) : null}
    </div>
  );
}

export function Bubble({ role, content, streaming }: { role: string; content: string; streaming?: boolean }) {
  const isUser = role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"} fade-up`}>
      <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${isUser ? "bg-sky-500/20 text-sky-50" : "bg-white/5 border border-white/8"}`}>
        <Rich text={content} />
        {streaming && <span className="blink">▋</span>}
      </div>
    </div>
  );
}

// Lightweight markdown-ish renderer: **bold**, bullet/▸ lines, blank lines.
function Rich({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <>
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-2" />;
        const bullet = /^\s*[-*•▸]\s+/.test(line);
        const clean = line.replace(/^\s*[-*•▸]\s+/, "");
        const parts = clean.split(/(\*\*[^*]+\*\*)/g).map((p, j) =>
          p.startsWith("**") && p.endsWith("**") ? <strong key={j}>{p.slice(2, -2)}</strong> : <span key={j}>{p}</span>,
        );
        return (
          <div key={i} className={bullet ? "flex gap-2 my-0.5" : "my-0.5"}>
            {bullet && <span className="text-sky-400">▸</span>}
            <span>{parts}</span>
          </div>
        );
      })}
    </>
  );
}
