import { useState, type ReactNode } from "react";

// Plain-English glossary for novice investors. Hover any term to learn it.
export const GLOSSARY: Record<string, string> = {
  ROE: "Return on Equity — profit earned for every $1 of shareholder money. Buffett likes 15%+ consistently.",
  ROA: "Return on Assets — profit per $1 of total assets. A cleaner quality check when buybacks distort ROE.",
  "P/E": "Price-to-Earnings — how many years of current earnings you're paying for. Lower can mean cheaper.",
  "P/B": "Price-to-Book — price vs. the company's net assets. Below ~1.5 was Graham's classic value zone.",
  "P/FCF": "Price-to-Free-Cash-Flow — price vs. the actual cash the business throws off. Lower is cheaper.",
  FCF: "Free Cash Flow — cash left after running and reinvesting in the business. The lifeblood of value.",
  "Debt/Equity": "Total debt vs. shareholder equity. Buffett prefers low debt (under ~0.5) — less fragility.",
  "Current ratio": "Current assets ÷ current liabilities. Above 1 means it can cover near-term bills.",
  "Margin of safety": "How far below your estimate of fair value the price sits. The bigger the cushion, the safer.",
  "Intrinsic value": "An estimate of what the business is actually worth, independent of the stock price.",
  "Graham Number": "A classic fair-value formula from Ben Graham using earnings and book value.",
  Moat: "A durable competitive advantage (brand, scale, network) that protects profits from rivals.",
  "Gross margin": "Revenue left after direct costs — a sign of pricing power and a possible moat.",
  "EPS growth": "How fast earnings-per-share are compounding. Steady growth signals a healthy business.",
  "Quality score": "Our 0–5 tally of Buffett quality traits: returns, margins, low debt, cash flow, consistency.",
  Grade: "A–F summary of business quality and value. A = high-quality and reasonably priced.",
};

export function Term({ children, tip }: { children: ReactNode; tip?: string }) {
  const key = typeof children === "string" ? children : "";
  const text = tip || GLOSSARY[key] || "";
  const [show, setShow] = useState(false);
  if (!text) return <>{children}</>;
  return (
    <span className="relative inline-flex items-center">
      <span
        className="cursor-help border-b border-dotted border-slate-500 text-slate-300"
        onMouseEnter={() => setShow(true)}
        onMouseLeave={() => setShow(false)}
        onClick={() => setShow((s) => !s)}
      >
        {children}
      </span>
      {show && (
        <span className="absolute z-50 bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-52 rounded-lg bg-slate-800 px-3 py-2 text-[11px] leading-snug text-slate-200 shadow-xl ring-1 ring-white/10">
          {text}
        </span>
      )}
    </span>
  );
}
