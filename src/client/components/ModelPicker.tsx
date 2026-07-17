import { useEffect, useRef, useState } from "react";
import { type ChatModel } from "../lib/api";

// Compact model dropdown. Shows the active model; the menu lists every model with
// its tagline and a badge (Kimi = Recommended, Llama = Fallback).
export default function ModelPicker({
  models,
  value,
  onChange,
  compact,
}: {
  models: ChatModel[];
  value: string;
  onChange: (id: string) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = models.find((m) => m.id === value) || models[0];

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  if (!active) return null;

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 transition px-2.5 py-1.5 text-xs"
        title="Choose the model that answers your questions"
      >
        <span className="text-slate-400">🧩</span>
        <span className="font-semibold text-slate-200">{active.label}</span>
        {active.badge === "recommended" && <span className="text-[9px] px-1 rounded bg-emerald-500/20 text-emerald-300 font-semibold">REC</span>}
        <span className="text-slate-500">▾</span>
      </button>

      {open && (
        <div className={`absolute z-50 mt-1.5 ${compact ? "right-0" : "left-0"} w-72 card p-1 fade-up`}>
          {models.map((m) => (
            <button
              key={m.id}
              onClick={() => { onChange(m.id); setOpen(false); }}
              className={`w-full text-left px-2.5 py-2 rounded-lg transition ${m.id === value ? "bg-white/10" : "hover:bg-white/5"}`}
            >
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm text-slate-100">{m.label}</span>
                {m.badge === "recommended" && <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold">MOST RECOMMENDED</span>}
                {m.badge === "fallback" && <span className="text-[9px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 font-semibold">FALLBACK</span>}
                {m.id === value && <span className="ml-auto text-emerald-400 text-xs">✓</span>}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">{m.tagline}</div>
              <div className="text-[10px] text-slate-600 mt-0.5">{m.vendor} · {m.contextK}K context{m.reasoning ? " · reasoning" : ""}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
