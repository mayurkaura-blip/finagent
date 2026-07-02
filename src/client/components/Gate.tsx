import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
    };
  }
}

// Turnstile-gated landing page. Only verified humans get into the app.
export default function Gate({ onPass }: { onPass: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [sitekey, setSitekey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    api
      .config()
      .then((c) => setSitekey(c.sitekey))
      .catch(() => setSitekey("1x00000000000000000000AA"));
  }, []);

  useEffect(() => {
    if (!sitekey || !ref.current) return;
    let timer: ReturnType<typeof setTimeout>;
    const render = () => {
      if (window.turnstile && ref.current) {
        ref.current.innerHTML = "";
        window.turnstile.render(ref.current, {
          sitekey,
          theme: "dark",
          callback: async (token: string) => {
            setVerifying(true);
            setError(null);
            try {
              const r = await api.verify(token);
              if (r.ok) onPass();
              else setError("Verification failed — please try again.");
            } catch {
              setError("Verification failed — please try again.");
            } finally {
              setVerifying(false);
            }
          },
          "error-callback": () => setError("Challenge could not load."),
        });
      } else {
        timer = setTimeout(render, 200);
      }
    };
    render();
    return () => clearTimeout(timer);
  }, [sitekey, onPass]);

  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="card w-full max-w-md p-8 fade-up text-center">
        <div className="flex items-center justify-center gap-2 mb-1">
          <Logo />
          <span className="text-2xl font-bold tracking-tight">FinAgent</span>
        </div>
        <p className="text-sm text-slate-400 mb-6">
          Your AI investment analyst — stocks, ETFs, crypto &amp; metals. Value reasoning meets technical signals.
        </p>

        <div className="flex justify-center mb-4 min-h-[68px] items-center" ref={ref} />

        {verifying && <p className="text-sm text-sky-400 blink">Verifying…</p>}
        {error && <p className="text-sm text-rose-400">{error}</p>}

        <p className="text-[11px] leading-relaxed text-slate-500 mt-6">
          Educational information only — not financial advice. Protected by Cloudflare Turnstile.
        </p>
      </div>
    </div>
  );
}

function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="6" fill="#0ea5e9" opacity="0.15" />
      <path d="M5 16l4-5 3 3 4-7" stroke="#34d399" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="16" cy="7" r="1.6" fill="#34d399" />
    </svg>
  );
}
