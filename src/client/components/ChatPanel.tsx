import { useEffect, useRef, useState } from "react";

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

// Conversational panel with streaming responses.
export default function ChatPanel({
  messages,
  streaming,
  busy,
  symbol,
  onSend,
}: {
  messages: Msg[];
  streaming: string;
  busy: boolean;
  symbol: string | null;
  onSend: (text: string) => void;
}) {
  const [input, setInput] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages, streaming]);

  function submit() {
    const t = input.trim();
    if (!t || busy) return;
    onSend(t);
    setInput("");
  }

  const empty = messages.length === 0 && !streaming;

  return (
    <div className="flex flex-col h-full">
      <div ref={scroller} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {empty && (
          <div className="h-full flex flex-col items-center justify-center text-center fade-up">
            <div className="text-lg font-semibold mb-1">Ask FinAgent</div>
            <p className="text-sm text-slate-400 max-w-sm mb-4">
              {symbol ? (
                <>
                  Context: <span className="text-sky-300 font-semibold">{symbol}</span>. Ask anything, or try:
                </>
              ) : (
                <>Pick a symbol above, then ask about value, technicals, entries, or risks.</>
              )}
            </p>
            <div className="flex flex-wrap gap-2 justify-center max-w-md">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => onSend(s)}
                  className="text-xs px-3 py-1.5 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 transition"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <Bubble key={i} role={m.role} content={m.content} />
        ))}
        {streaming && <Bubble role="assistant" content={streaming} streaming />}
      </div>

      <div className="p-3 border-t border-white/8">
        <div className="flex items-end gap-2 bg-white/5 border border-white/10 rounded-2xl px-3 py-2 focus-within:border-sky-400/50 transition">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder={symbol ? `Ask about ${symbol}…` : "Ask FinAgent anything…"}
            className="flex-1 bg-transparent outline-none text-sm resize-none max-h-32 py-1 placeholder:text-slate-500"
          />
          <button
            onClick={submit}
            disabled={busy || !input.trim()}
            className="shrink-0 h-8 w-8 rounded-xl bg-sky-500 text-white grid place-items-center disabled:opacity-40 hover:bg-sky-400 transition"
            title="Send"
          >
            {busy ? <span className="blink">•</span> : "↑"}
          </button>
        </div>
        <p className="text-[10px] text-slate-600 mt-1.5 text-center">
          Educational information only — not financial advice. Verify independently.
        </p>
      </div>
    </div>
  );
}

function Bubble({ role, content, streaming }: { role: string; content: string; streaming?: boolean }) {
  const isUser = role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"} fade-up`}>
      <div
        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
          isUser ? "bg-sky-500/20 text-sky-50" : "bg-white/5 border border-white/8"
        }`}
      >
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
