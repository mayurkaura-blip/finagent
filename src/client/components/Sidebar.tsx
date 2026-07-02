import type { Conversation, WatchRow } from "../lib/api";
import Watchlist from "./Watchlist";

// Left rail: new chat, conversation history, and the watchlist.
export default function Sidebar({
  conversations,
  activeId,
  onOpen,
  onNew,
  onDelete,
  watch,
  watchLoading,
  onSelectSymbol,
  onRemoveWatch,
  onSetTarget,
}: {
  conversations: Conversation[];
  activeId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  watch: WatchRow[];
  watchLoading: boolean;
  onSelectSymbol: (s: string) => void;
  onRemoveWatch: (s: string) => void;
  onSetTarget: (s: string, target: number | null) => void;
}) {
  return (
    <aside className="w-64 shrink-0 h-full flex flex-col gap-4 p-3 border-r border-white/8 overflow-y-auto">
      <button
        onClick={onNew}
        className="w-full flex items-center justify-center gap-2 h-10 rounded-xl bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 transition font-semibold text-sm"
      >
        <span className="text-lg leading-none">+</span> New chat
      </button>

      <div>
        <h3 className="text-xs uppercase tracking-wide text-slate-400 font-semibold mb-2">History</h3>
        {conversations.length === 0 ? (
          <p className="text-xs text-slate-500">No conversations yet.</p>
        ) : (
          <ul className="space-y-1">
            {conversations.map((c) => (
              <li key={c.id} className="group">
                <div
                  className={`flex items-center justify-between px-2.5 py-2 rounded-lg cursor-pointer transition ${
                    activeId === c.id ? "bg-white/10" : "hover:bg-white/6"
                  }`}
                  onClick={() => onOpen(c.id)}
                >
                  <span className="text-sm truncate">{c.title || "Untitled"}</span>
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(c.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-400 text-xs px-1"
                    title="Delete"
                  >
                    ✕
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-white/8 pt-3">
        <Watchlist rows={watch} loading={watchLoading} onSelect={onSelectSymbol} onRemove={onRemoveWatch} onSetTarget={onSetTarget} />
      </div>
    </aside>
  );
}
