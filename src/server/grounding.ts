// Shared grounding + non-streaming model runner. Builds the same live-data
// context the chat agent uses (technical + conviction + fundamentals + news),
// so the A/B compare endpoint reasons over identical inputs across models.

import { analyzeSymbol, analysisToContext } from "./analyze";
import { getScorecard, scorecardToContext } from "./fundamentals";
import { getSymbolNews, newsToContext } from "./news";
import { getConviction, convictionToContext } from "./thesis";
import { getMacro, macroConfigured, macroToContext } from "./macro";
import { getAnalystView, analystsConfigured, analystToContext } from "./analysts";
import { getEarningsDetail, earningsToContext } from "./earnings";
import { sectorContextFor } from "./sectorContext";
import { withLiveData, SYSTEM_PROMPT } from "./personas";
import { FALLBACK_MODEL } from "./models";
import { gatewayConfigured, gatewayText } from "./gateway";
import type { Env, ChatMessage } from "./types";

// Assemble the authoritative live-data block for a symbol (all fetches cached).
// Macro (FRED) + analyst consensus (Finnhub) are included only when their API
// keys are configured — they short-circuit instantly otherwise, so no latency cost.
export async function buildDataBlock(symbol: string | null, env: Env): Promise<string> {
  if (!symbol) {
    return "(no specific asset selected — answer generally and invite the user to pick a symbol for live analysis)";
  }
  const wantMacro = macroConfigured(env);
  const wantAnalyst = analystsConfigured(env);
  const [aRes, nRes, sRes, cRes, mRes, anRes, eRes, secRes] = await Promise.allSettled([
    analyzeSymbol(symbol),
    getSymbolNews(symbol),
    getScorecard(symbol),
    getConviction(symbol),
    wantMacro ? getMacro(env) : Promise.resolve(null),
    wantAnalyst ? getAnalystView(env, symbol) : Promise.resolve(null),
    getEarningsDetail(env, symbol),
    sectorContextFor(env, symbol),
  ]);
  let block =
    aRes.status === "fulfilled"
      ? analysisToContext(aRes.value)
      : `(could not fetch live data for ${symbol} right now)`;
  if (cRes.status === "fulfilled") block += `\n\n${convictionToContext(cRes.value)}`;
  if (sRes.status === "fulfilled" && sRes.value.covered) block += `\n\n${scorecardToContext(sRes.value)}`;
  if (anRes.status === "fulfilled" && anRes.value && anRes.value.available) block += `\n\n${analystToContext(anRes.value)}`;
  if (eRes.status === "fulfilled" && eRes.value.available) block += `\n\n${earningsToContext(eRes.value)}`;
  if (secRes.status === "fulfilled" && secRes.value) block += `\n\n${secRes.value}`;
  if (nRes.status === "fulfilled" && nRes.value.articles.length) block += `\n\n${newsToContext(nRes.value)}`;
  if (mRes.status === "fulfilled" && mRes.value && mRes.value.available) block += `\n\n${macroToContext(mRes.value)}`;
  return block;
}

export function systemForData(dataBlock: string): string {
  return dataBlock ? withLiveData(dataBlock) : SYSTEM_PROMPT;
}

// Run one model once (non-streaming) through the AI Gateway. Returns the text +
// elapsed ms, or an error string. Used for A/B comparison.
export async function runModelOnce(
  env: Env,
  model: string,
  messages: ChatMessage[],
): Promise<{ model: string; text: string; ms: number; error?: string }> {
  const opts = env.AI_GATEWAY_ID ? { gateway: { id: env.AI_GATEWAY_ID } } : {};
  const started = Date.now();

  const extract = (res: any): string => {
    let t = res?.response ?? res?.choices?.[0]?.message?.content ?? "";
    t = t.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    return t;
  };

  // 1) Primary: AI Gateway compat endpoint (dynamic route + centralized routing).
  if (gatewayConfigured(env)) {
    try {
      const text = await gatewayText(env, { model, messages, stream: false, maxTokens: 1200 });
      return { model, text, ms: Date.now() - started };
    } catch (e) {
      // fall through to the native binding
      console.error(`gatewayText ${model}:`, e instanceof Error ? e.message : String(e));
    }
  }

  // 2) Fallback: native Workers AI binding (dynamic/* has no binding equivalent,
  //    so map it to the configured default model).
  const bindingModel = model.startsWith("@cf/") ? model : env.AI_MODEL || FALLBACK_MODEL;
  const input: Record<string, unknown> = { messages, max_tokens: 1200 };
  if (/kimi|moonshot/i.test(bindingModel)) input.chat_template_kwargs = { thinking: false };
  try {
    const res: any = await env.AI.run(bindingModel, input as any, opts as any);
    const text = extract(res);
    if (text) return { model, text, ms: Date.now() - started };
    throw new Error("empty response");
  } catch (e) {
    if (bindingModel !== FALLBACK_MODEL) {
      try {
        const res: any = await env.AI.run(FALLBACK_MODEL, { messages, max_tokens: 1000 } as any, opts as any);
        const text = extract(res);
        return { model, text: text || "(no response)", ms: Date.now() - started, error: `primary failed (${e instanceof Error ? e.message : e}); showed fallback` };
      } catch {
        /* fall through */
      }
    }
    return { model, text: "", ms: Date.now() - started, error: e instanceof Error ? e.message : String(e) };
  }
}
