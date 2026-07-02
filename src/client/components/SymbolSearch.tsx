import { useEffect, useRef, useState } from "react";
import { api, type SearchHit } from "../lib/api";
import { assetColor } from "../lib/format";

// Symbol combobox: type to search OR free-text enter. Supports stocks, ETFs,
// crypto, commodities, indices.
export default function SymbolSearch({ onSelect }: { onSelect: (sym: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!q.trim()) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      api
        .search(q)
        .then((r) => {
          setHits(r.results);
          setOpen(true);
          setActive(0);
        })
        .catch(() => setHits([]));
    }, 220);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  function choose(sym: string) {
    if (!sym.trim()) return;
    onSelect(sym.trim().toUpperCase());
    setQ("");
    setHits([]);
    setOpen(false);
  }

  return (
    <div className="relative w-full max-w-md" ref={box}>
      <div className="flex items-center gap-2 px-3 h-10 rounded-xl bg-white/5 border border-white/10 focus-within:border-sky-400/50 transition">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" className="text-slate-400">
          <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
          <path d="M21 21l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => hits.length && setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, hits.length - 1));
            else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
            else if (e.key === "Enter") choose(hits[active]?.symbol || q);
          }}
          placeholder="Search a symbol — AAPL, BTC, GOLD, SPY…"
          className="bg-transparent outline-none text-sm w-full placeholder:text-slate-500"
        />
      </div>

      {open && hits.length > 0 && (
        <div className="absolute z-30 mt-1 w-full card overflow-hidden fade-up">
          {hits.map((h, i) => (
            <button
              key={h.symbol}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(h.symbol)}
              className={`w-full flex items-center justify-between px-3 py-2 text-left text-sm ${i === active ? "bg-white/8" : ""}`}
            >
              <span className="flex items-center gap-2">
                <span className="font-semibold">{h.symbol}</span>
                <span className="text-slate-400 truncate max-w-[200px]">{h.name}</span>
              </span>
              <span className="chip" style={{ background: `${assetColor[h.assetType] ?? "#64748b"}22`, color: assetColor[h.assetType] ?? "#94a3b8" }}>
                {h.assetType}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
