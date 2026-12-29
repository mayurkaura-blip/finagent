import { useCallback, useEffect, useState } from "react";
import { api, streamChat, type Analysis, type AnalystView, type ChatModel, type CleanResult, type CompareResult, type Conversation, type Conviction, type DayTradeSetup, type EarningsInfo, type FearGreed, type MacroSnapshot, type NewsResult, type Scorecard, type WatchRow } from "./lib/api";
import Gate from "./components/Gate";
import SymbolSearch from "./components/SymbolSearch";
import FearGreedGauge from "./components/FearGreedGauge";
import ConvictionCard from "./components/ConvictionCard";
import AnalysisCard from "./components/AnalysisCard";
import BuffettCard from "./components/BuffettCard";
import ValuePicks from "./components/ValuePicks";
import CleanPicks from "./components/CleanPicks";
import NewsFeed from "./components/NewsFeed";
import FilingsCard from "./components/FilingsCard";
import DayTradeCard from "./components/DayTradeCard";
import IndiaMarket from "./components/IndiaMarket";
import AlertsFeed from "./components/AlertsFeed";
import EarningsCard from "./components/EarningsCard";
import AnalystCard from "./components/AnalystCard";
import MacroCard from "./components/MacroCard";
import MarketView from "./components/MarketView";
import PortfolioView from "./components/PortfolioView";
import ChatPanel from "./components/ChatPanel";
import Sidebar from "./components/Sidebar";

interface Msg {
  role: string;
  content: string;
}

export default function App() {
  const [gated, setGated] = useState<boolean>(() => localStorage.getItem("finagent_ok") === "1");

  const [view, setView] = useState<"chat" | "picks" | "sectors" | "portfolio" | "clean" | "india">("chat");
  const [symbol, setSymbol] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [news, setNews] = useState<NewsResult | null>(null);
  const [newsLoading, setNewsLoading] = useState(false);
  const [fundamentals, setFundamentals] = useState<Scorecard | null>(null);
  const [fundamentalsLoading, setFundamentalsLoading] = useState(false);
  const [conviction, setConviction] = useState<Conviction | null>(null);
  const [convictionLoading, setConvictionLoading] = useState(false);
  const [cleanResult, setCleanResult] = useState<CleanResult | null>(null);
  const [daySetup, setDaySetup] = useState<DayTradeSetup | null>(null);
  const [daySetupLoading, setDaySetupLoading] = useState(false);
  const [fg, setFg] = useState<FearGreed | null>(null);
  const [earnings, setEarnings] = useState<EarningsInfo | null>(null);
  const [earningsLoading, setEarningsLoading] = useState(false);
  const [analyst, setAnalyst] = useState<AnalystView | null>(null);
  const [macro, setMacro] = useState<MacroSnapshot | null>(null);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [chatModels, setChatModels] = useState<ChatModel[]>([]);
  const [chatModel, setChatModel] = useState<string>("@cf/moonshotai/kimi-k2.6");
  const [compareResult, setCompareResult] = useState<CompareResult | null>(null);
  const [comparing, setComparing] = useState(false);

  const [watch, setWatch] = useState<WatchRow[]>([]);
  const [watchLoading, setWatchLoading] = useState(false);

  const refreshConversations = useCallback(() => {
    api.conversations().then((r) => setConversations(r.conversations)).catch(() => {});
  }, []);

  const refreshWatch = useCallback(() => {
    setWatchLoading(true);
    api
      .watchlist(true)
      .then((r) => setWatch(r.watchlist))
      .catch(() => {})
      .finally(() => setWatchLoading(false));
  }, []);

  useEffect(() => {
    if (!gated) return;
    api.fearGreed().then(setFg).catch(() => {});
    api.models().then((r) => setChatModels(r.models)).catch(() => {});
    api.macro().then(setMacro).catch(() => {});
    refreshConversations();
    refreshWatch();
  }, [gated, refreshConversations, refreshWatch]);

  const selectSymbol = useCallback((sym: string) => {
    setSymbol(sym);
    setView("chat");
    setAnalysis(null);
    setAnalysisLoading(true);
    api
      .analyze(sym)
      .then(setAnalysis)
      .catch(() => setAnalysis(null))
      .finally(() => setAnalysisLoading(false));
    // Recent news + sentiment loads in parallel.
    setNews(null);
    setNewsLoading(true);
    api
      .news(sym)
      .then(setNews)
      .catch(() => setNews(null))
      .finally(() => setNewsLoading(false));
    // Buffett-style fundamentals (SEC) load in parallel; US stocks only.
    setFundamentals(null);
    setFundamentalsLoading(true);
    api
      .fundamentals(sym)
      .then(setFundamentals)
      .catch(() => setFundamentals(null))
      .finally(() => setFundamentalsLoading(false));
    // Clean Picks compliance check (US stocks only; degrades gracefully otherwise).
    setCleanResult(null);
    api.clean(sym).then(setCleanResult).catch(() => setCleanResult(null));
    // Day Trade Setup — ORB detection + exit plan (US equities only; fast ~1-3s).
    setDaySetup(null);
    setDaySetupLoading(true);
    api.daySetup(sym).then(setDaySetup).catch(() => setDaySetup(null)).finally(() => setDaySetupLoading(false));
    // Earnings calendar (stocks only) + Wall-Street consensus (needs FINNHUB_API_KEY).
    setEarnings(null);
    setEarningsLoading(true);
    api.earnings(sym).then(setEarnings).catch(() => setEarnings(null)).finally(() => setEarningsLoading(false));
    setAnalyst(null);
    api.analyst(sym).then(setAnalyst).catch(() => setAnalyst(null));
    // Blended fund-manager conviction (fuses all lenses).
    setConviction(null);
    setConvictionLoading(true);
    api
      .conviction(sym)
      .then(setConviction)
      .catch(() => setConviction(null))
      .finally(() => setConvictionLoading(false));
  }, []);

  const send = useCallback(
    async (text: string) => {
      setBusy(true);
      setMessages((m) => [...m, { role: "user", content: text }]);
      setStreaming("");
      try {
        const convId = await streamChat(
          { conversationId: activeId ?? undefined, symbol: symbol ?? undefined, message: text, model: chatModel },
          (full) => setStreaming(full),
        );
        setStreaming((finalText) => {
          setMessages((m) => [...m, { role: "assistant", content: finalText }]);
          return "";
        });
        if (convId && convId !== activeId) setActiveId(convId);
        refreshConversations();
      } catch {
        setMessages((m) => [...m, { role: "assistant", content: "Sorry — something went wrong reaching the agent." }]);
        setStreaming("");
      } finally {
        setBusy(false);
      }
    },
    [activeId, symbol, refreshConversations, chatModel],
  );

  const compare = useCallback(
    async (text: string, pair: [string, string]) => {
      setComparing(true);
      setCompareResult(null);
      try {
        setCompareResult(await api.compare(text, symbol, pair));
      } catch {
        setCompareResult(null);
      } finally {
        setComparing(false);
      }
    },
    [symbol],
  );

  const openConversation = useCallback((id: string) => {
    setActiveId(id);
    api
      .conversation(id)
      .then((r) => setMessages(r.messages.map((m) => ({ role: m.role, content: m.content }))))
      .catch(() => setMessages([]));
  }, []);

  const newChat = useCallback(() => {
    setActiveId(null);
    setMessages([]);
    setStreaming("");
  }, []);

  const deleteConversation = useCallback(
    (id: string) => {
      api.deleteConversation(id).then(() => {
        if (id === activeId) newChat();
        refreshConversations();
      });
    },
    [activeId, newChat, refreshConversations],
  );

  const addWatch = useCallback(
    (sym: string) => {
      api.addWatch(sym).then(refreshWatch);
    },
    [refreshWatch],
  );
  const removeWatch = useCallback(
    (sym: string) => {
      api.removeWatch(sym).then(refreshWatch);
    },
    [refreshWatch],
  );
  const setTarget = useCallback(
    (sym: string, target: number | null) => {
      api.setTarget(sym, target).then(refreshWatch).catch(() => {});
    },
    [refreshWatch],
  );

  if (!gated) {
    return (
      <Gate
        onPass={() => {
          localStorage.setItem("finagent_ok", "1");
          setGated(true);
        }}
      />
    );
  }

  const inWatchlist = !!symbol && watch.some((w) => w.symbol === symbol);

  return (
    <div className="h-screen flex flex-col">
      {/* top bar */}
      <header className="h-14 shrink-0 flex items-center gap-4 px-4 border-b border-white/8">
        <div className="flex items-center gap-2 shrink-0">
          <Logo />
          <span className="font-bold tracking-tight hidden sm:block">FinAgent</span>
        </div>
        <nav className="hidden sm:flex items-center gap-1 bg-white/5 rounded-lg p-0.5 shrink-0">
          <button
            onClick={() => setView("chat")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${view === "chat" ? "bg-white/10 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            Analyze
          </button>
          <button
            onClick={() => setView("picks")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${view === "picks" ? "bg-white/10 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            🎩 Value Picks
          </button>
          <button
            onClick={() => setView("sectors")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${view === "sectors" ? "bg-white/10 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            🌍 Indexes
          </button>
          <button
            onClick={() => setView("portfolio")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition whitespace-nowrap ${view === "portfolio" ? "bg-white/10 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            💼 Investment Portfolio
          </button>
          <button
            onClick={() => setView("clean")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${view === "clean" ? "bg-white/10 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            ✦ Clean Picks
          </button>
          <button
            onClick={() => setView("india")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${view === "india" ? "bg-white/10 text-white" : "text-slate-400 hover:text-slate-200"}`}
          >
            🇮🇳 India
          </button>
        </nav>
        <div className="flex-1 flex justify-center">
          <SymbolSearch onSelect={selectSymbol} />
        </div>
        <div className="shrink-0 flex items-center gap-2">
          <div className="hidden md:block">
            <FearGreedGauge fg={fg} compact />
          </div>
          <AlertsFeed onSelectSymbol={selectSymbol} />
          <span className="chip bg-amber-400/10 text-amber-300 hidden lg:inline-flex">Educational only</span>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        <div className="hidden md:flex">
          <Sidebar
            conversations={conversations}
            activeId={activeId}
            onOpen={openConversation}
            onNew={newChat}
            onDelete={deleteConversation}
            watch={watch}
            watchLoading={watchLoading}
            onSelectSymbol={selectSymbol}
            onRemoveWatch={removeWatch}
            onSetTarget={setTarget}
          />
        </div>

        {view === "picks" ? (
          <main className="flex-1 min-w-0 overflow-y-auto">
            <ValuePicks onSelect={selectSymbol} />
          </main>
        ) : view === "sectors" ? (
          <MarketView />
        ) : view === "portfolio" ? (
          <PortfolioView />
        ) : view === "clean" ? (
          <main className="flex-1 min-w-0 overflow-y-auto">
            <CleanPicks onSelect={selectSymbol} />
          </main>
        ) : view === "india" ? (
          <main className="flex-1 min-w-0 overflow-y-auto">
            <IndiaMarket onSelect={selectSymbol} />
          </main>
        ) : (
          <>
            {/* center: chat */}
            <main className="flex-1 min-w-0 border-r border-white/8">
              <ChatPanel
                messages={messages}
                streaming={streaming}
                busy={busy}
                symbol={symbol}
                onSend={send}
                models={chatModels}
                model={chatModel}
                onModelChange={setChatModel}
                onCompare={compare}
                compareResult={compareResult}
                comparing={comparing}
                onClearCompare={() => setCompareResult(null)}
              />
            </main>

            {/* right: analysis + value + news */}
            <section className="w-[300px] lg:w-[420px] shrink-0 overflow-y-auto p-4 space-y-4 hidden lg:block">
              {symbol || analysisLoading ? (
                <>
                  {cleanResult && (
                    <div className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl ring-1 fade-up ${
                      cleanResult.covered
                        ? cleanResult.compliant
                          ? "bg-emerald-500/10 ring-emerald-500/30"
                          : "bg-white/5 ring-white/10"
                        : "hidden"
                    }`}>
                      {cleanResult.covered && cleanResult.compliant ? (
                        <>
                          <span className="text-emerald-400 text-base font-bold shrink-0">✦</span>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-emerald-300">Clean Pick</div>
                            <div className="text-[10px] text-emerald-500 leading-snug">Passes all 4 screens — business activity, debt, liquid assets &amp; receivables</div>
                          </div>
                          <span className="ml-auto shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">{cleanResult.purityScore}/100</span>
                        </>
                      ) : cleanResult.covered && !cleanResult.compliant ? (
                        <>
                          <span className="text-slate-500 text-base shrink-0">✦</span>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-400">Not a Clean Pick</div>
                            <div className="text-[10px] text-slate-600 leading-snug truncate max-w-[260px]">
                              {cleanResult.disqualifiers[0] ?? "Does not pass all screens"}
                            </div>
                          </div>
                        </>
                      ) : null}
                    </div>
                  )}
                  <ConvictionCard data={conviction} loading={convictionLoading} />
                  <EarningsCard data={earnings} loading={earningsLoading} />
                  <AnalystCard data={analyst} />
                  <DayTradeCard data={daySetup} loading={daySetupLoading} />
                  <AnalysisCard analysis={analysis} loading={analysisLoading} onWatch={addWatch} inWatchlist={inWatchlist} />
                  <BuffettCard data={fundamentals} loading={fundamentalsLoading} />
                  <FilingsCard symbol={symbol} />
                  <NewsFeed news={news} loading={newsLoading} symbol={symbol} />
                  <MacroCard data={macro} />
                </>
              ) : (
                <>
                <div className="card p-6 text-center fade-up">
                  <FearGreedGauge fg={fg} />
                  <h3 className="font-semibold mt-4 mb-1">Pick an asset to analyze</h3>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    Search any stock, ETF, crypto, or commodity above — or open{" "}
                    <button onClick={() => setView("picks")} className="text-sky-400 hover:underline font-semibold">Value Picks</button>{" "}
                    for Buffett-style undervalued stocks. FinAgent computes live technicals, a value scorecard, and short- &amp; long-term targets.
                  </p>
                  <div className="flex flex-wrap gap-2 justify-center mt-4">
                    {["AAPL", "NVDA", "BTC", "GOLD", "SILVER", "SPY"].map((s) => (
                      <button
                        key={s}
                        onClick={() => selectSymbol(s)}
                        className="text-xs px-3 py-1.5 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 transition font-semibold"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
                <MacroCard data={macro} />
                </>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="6" fill="#0ea5e9" opacity="0.15" />
      <path d="M5 16l4-5 3 3 4-7" stroke="#34d399" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="16" cy="7" r="1.6" fill="#34d399" />
    </svg>
  );
}
