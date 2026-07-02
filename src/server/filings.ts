// Earnings & filings intelligence from SEC EDGAR (keyless).
//  - Lists the latest 10-K / 10-Q / proxy (DEF 14A) filings with links.
//  - Extracts MD&A + Risk Factors from the latest annual/quarterly report and
//    has the LLM summarize "what changed", management tone, and key risks.
// All source text is the real filing; the model only summarizes it.

import { resolveCIK } from "./fundamentals";
import type { Env, FilingRef, FilingsResult } from "./types";

const SEC_UA = "FinAgent research (mayurkaura@cloudflare.com)";

interface Entry<T> {
  v: T;
  exp: number;
}
const cache = new Map<string, Entry<unknown>>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.v as T;
  const v = await fn();
  cache.set(key, { v, exp: Date.now() + ttlMs });
  return v;
}

async function secFetchJson(url: string): Promise<any> {
  const r = await fetch(url, { headers: { "User-Agent": SEC_UA, Accept: "application/json" } });
  if (!r.ok) throw new Error(`SEC ${r.status}`);
  return r.json();
}
async function secFetchText(url: string): Promise<string> {
  const r = await fetch(url, { headers: { "User-Agent": SEC_UA } });
  if (!r.ok) throw new Error(`SEC ${r.status}`);
  return r.text();
}

// ---------------------------------------------------------------- filing list
const FORMS_OF_INTEREST = ["10-K", "10-Q", "DEF 14A", "8-K"];

export async function getFilingList(ticker: string): Promise<{ name: string; cik: string; filings: FilingRef[] }> {
  const sym = ticker.trim().toUpperCase();
  const ref = await resolveCIK(sym);
  if (!ref) throw new Error("not a US SEC filer");
  return cached(`filinglist:${ref.cik}`, 6 * 60 * 60_000, async () => {
    const sub = await secFetchJson(`https://data.sec.gov/submissions/CIK${ref.cik}.json`);
    const r = sub?.filings?.recent;
    const cikInt = parseInt(ref.cik, 10);
    const out: FilingRef[] = [];
    const seen = new Set<string>();
    if (r?.form) {
      for (let i = 0; i < r.form.length; i++) {
        const form = r.form[i];
        if (!FORMS_OF_INTEREST.includes(form)) continue;
        if (seen.has(form) && form !== "8-K") continue; // one each except recent 8-Ks
        if (form === "8-K" && out.filter((f) => f.form === "8-K").length >= 2) continue;
        seen.add(form);
        const accn = (r.accessionNumber[i] || "").replace(/-/g, "");
        const doc = r.primaryDocument[i] || "";
        out.push({
          form,
          filingDate: r.filingDate[i] || "",
          reportDate: r.reportDate?.[i] || "",
          description: r.primaryDocDescription?.[i] || form,
          url: doc ? `https://www.sec.gov/Archives/edgar/data/${cikInt}/${accn}/${doc}` : `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${ref.cik}&type=${encodeURIComponent(form)}`,
        });
        if (out.length >= 6) break;
      }
    }
    return { name: ref.title, cik: ref.cik, filings: out };
  });
}

// ---------------------------------------------------------------- text extraction
function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#?[a-z0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Extract a section starting at the LAST occurrence of a header (skips the
// table-of-contents entry, which appears first), capped to `len` chars.
function extractSection(text: string, patterns: RegExp[], len: number): string {
  for (const p of patterns) {
    const matches = [...text.matchAll(p)];
    if (matches.length) {
      const idx = matches[matches.length - 1].index ?? 0;
      return text.slice(idx, idx + len);
    }
  }
  return "";
}

// ---------------------------------------------------------------- AI summary helper
async function kimiText(env: Env, system: string, user: string): Promise<string> {
  const model = env.AI_MODEL || "@cf/moonshotai/kimi-k2.6";
  const fallback = env.AI_FALLBACK_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
  const isKimi = /kimi|moonshot/i.test(model);
  const input: Record<string, unknown> = {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    max_tokens: 900,
  };
  if (isKimi) input.chat_template_kwargs = { thinking: false };
  const extract = (res: any): string =>
    res?.response ?? res?.choices?.[0]?.message?.content ?? "";

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res: any = await env.AI.run(model, input as any);
      const t = extract(res).trim();
      if (t) return t;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!/capacity|3040|429|overload|temporarily/i.test(msg)) break;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  // Fallback model
  try {
    const res: any = await env.AI.run(fallback, {
      messages: input.messages,
      max_tokens: 900,
    } as any);
    return extract(res).trim();
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------- filing summary
export async function getFilingSummary(ticker: string, env: Env): Promise<FilingsResult> {
  const sym = ticker.trim().toUpperCase();
  const list = await getFilingList(sym);
  const latest = list.filings.find((f) => f.form === "10-K") || list.filings.find((f) => f.form === "10-Q");
  if (!latest) {
    return { symbol: sym, name: list.name, filings: list.filings, summary: "", tone: "n/a", covered: false, asOf: new Date().toISOString(), source: "SEC EDGAR" };
  }
  return cached(`filingsum:${sym}:${latest.filingDate}`, 24 * 60 * 60_000, async () => {
    let mdna = "";
    let risks = "";
    try {
      const html = await secFetchText(latest.url);
      const text = stripHtml(html);
      mdna = extractSection(
        text,
        [/Management.{0,3}s Discussion and Analysis of Financial Condition/gi, /Management.{0,3}s Discussion and Analysis/gi],
        9000,
      );
      risks = extractSection(text, [/Risk Factors/gi], 4500);
    } catch {
      /* extraction best-effort */
    }
    const corpus = `=== ${latest.form} filed ${latest.filingDate} ===\n\nMANAGEMENT'S DISCUSSION & ANALYSIS:\n${mdna}\n\nRISK FACTORS:\n${risks}`.slice(0, 13000);

    const system =
      "You are an equity research analyst explaining a company's SEC filing to a NON-EXPERT investor. Use only the filing text provided. Be concrete and plain-spoken. Do not invent numbers. End with one line: 'Not financial advice.'";
    const user = `From this ${latest.form} for ${list.name} (${sym}), write a concise briefing with these sections:\n\n**What changed** — the most important shifts in revenue, margins, segments, or strategy (2-4 bullets).\n**Management tone** — start this section with exactly one word in caps (CONFIDENT, STEADY, CAUTIOUS, or DEFENSIVE), then one sentence why.\n**Top risks** — the 3 most material risks in plain English (3 bullets).\n**Bottom line** — one sentence a value investor would take away.\n\nFiling text:\n${corpus}`;

    let summary = "";
    if (mdna || risks) summary = await kimiText(env, system, user);

    // Derive a tone chip from the summary.
    let tone = "n/a";
    const tm = summary.match(/\b(CONFIDENT|STEADY|CAUTIOUS|DEFENSIVE)\b/);
    if (tm) tone = tm[1].toLowerCase();

    return {
      symbol: sym,
      name: list.name,
      filings: list.filings,
      summary: summary || "Could not extract a readable summary from the latest filing.",
      tone,
      covered: Boolean(summary),
      analyzedForm: latest.form,
      analyzedDate: latest.filingDate,
      asOf: new Date().toISOString(),
      source: "SEC EDGAR",
    };
  });
}

// Compact text form to ground the chat agent.
export function filingsToContext(f: FilingsResult): string {
  if (!f.covered) return `FILINGS (${f.symbol}): latest filings listed but no narrative summary available.`;
  return `LATEST FILING ANALYSIS (${f.name}, ${f.symbol}) — ${f.analyzedForm} filed ${f.analyzedDate}, management tone ${f.tone}:\n${f.summary}`;
}
