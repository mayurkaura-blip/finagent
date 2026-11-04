// AI Gateway client — routes inference through the account's DEFAULT gateway via
// the OpenAI-compatible endpoint, so model selection / routing / fallback can be
// managed centrally in the gateway (including the user's `dynamic/mydefaultroute`
// dynamic route). Uses fetch (not the OpenAI SDK) to keep the Worker bundle lean.
//
//   POST https://gateway.ai.cloudflare.com/v1/{account}/default/compat/chat/completions
//   Authorization: Bearer <CF_AIG_TOKEN>
//
// Falls back to the native env.AI.run binding at the call sites if this path is
// unavailable (missing token / non-200), so the app never breaks.

import type { Env, ChatMessage } from "./types";

const ACCOUNT_ID = "30b97f743cebd7c69d863c28a16489f5";
const GATEWAY_ID = "default";

export function gatewayConfigured(env: Env): boolean {
  return !!env.CF_AIG_TOKEN;
}

function compatUrl(env: Env): string {
  const acct = env.CF_ACCOUNT_ID || ACCOUNT_ID;
  const gw = env.AI_GATEWAY_ID || GATEWAY_ID;
  return `https://gateway.ai.cloudflare.com/v1/${acct}/${gw}/compat/chat/completions`;
}

// Map an internal model id to the compat endpoint's provider-prefixed name.
//  - "dynamic/..."      → passed through (gateway dynamic route)
//  - already prefixed   → passed through (openai/, workers-ai/, anthropic/, ...)
//  - "@cf/..."          → prefixed with "workers-ai/"
export function toCompatModel(id: string): string {
  if (!id) return "dynamic/mydefaultroute";
  if (id.startsWith("dynamic/")) return id;
  if (/^[a-z0-9-]+\//.test(id) && !id.startsWith("@cf/")) return id;
  if (id.startsWith("@cf/")) return `workers-ai/${id}`;
  return id;
}

// Kimi needs thinking mode disabled so the token budget produces the answer, not
// hidden reasoning. The account's dynamic route currently resolves to Kimi and
// doesn't auto-pass this, so treat dynamic routes the same way (harmless for
// providers that ignore unknown chat_template_kwargs).
function needsThinkingOff(model: string): boolean {
  return /kimi|moonshot/i.test(model) || model.startsWith("dynamic/");
}

interface GatewayOpts {
  model: string;
  messages: ChatMessage[];
  stream: boolean;
  maxTokens?: number;
}

// Streaming call → returns the raw SSE ReadableStream (OpenAI delta format, which
// aiSseToText already parses). Throws on non-200 so the caller can fall back.
export async function gatewayStream(env: Env, o: GatewayOpts): Promise<ReadableStream<Uint8Array>> {
  const body: Record<string, unknown> = {
    model: toCompatModel(o.model),
    messages: o.messages,
    stream: true,
    max_tokens: o.maxTokens ?? 1500,
  };
  if (needsThinkingOff(o.model)) body.chat_template_kwargs = { thinking: false };
  // Abort if the gateway doesn't return response headers promptly, so a stalled
  // connection can't hang the Worker (the caller falls back to the AI binding).
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  let res: Response;
  try {
    res = await fetch(compatUrl(env), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.CF_AIG_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(`gateway ${res.status}: ${detail.slice(0, 200)}`);
  }
  return res.body;
}

// Non-streaming call → returns the assistant text (<think> stripped). Throws on
// non-200 / empty so the caller can fall back.
export async function gatewayText(env: Env, o: GatewayOpts): Promise<string> {
  const body: Record<string, unknown> = {
    model: toCompatModel(o.model),
    messages: o.messages,
    max_tokens: o.maxTokens ?? 1200,
  };
  if (needsThinkingOff(o.model)) body.chat_template_kwargs = { thinking: false };
  // Hard timeout so a stalled gateway call can't hang the Worker; caller falls back.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 30000);
  let res: Response;
  try {
    res = await fetch(compatUrl(env), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.CF_AIG_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`gateway ${res.status}: ${detail.slice(0, 200)}`);
  }
  const json = (await res.json()) as any;
  let text = json?.choices?.[0]?.message?.content ?? "";
  text = String(text).replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (!text) throw new Error("gateway: empty response");
  return text;
}
