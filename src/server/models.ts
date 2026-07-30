// Curated Workers AI model catalog for chat + A/B comparison. All IDs verified
// against the live Workers AI catalog. Kimi K2.6 is the default/recommended;
// Llama 3.3 70B is the fast fallback the agent auto-uses on capacity errors.

export interface ChatModel {
  id: string;
  label: string;
  vendor: string;
  tagline: string;
  contextK: number;
  badge?: "recommended" | "fallback";
  reasoning: boolean;
}

export const CHAT_MODELS: ChatModel[] = [
  {
    id: "dynamic/mydefaultroute",
    label: "Smart Route (Gateway)",
    vendor: "AI Gateway",
    tagline: "Dynamic route — model, fallback & A/B managed in AI Gateway",
    contextK: 262,
    badge: "recommended",
    reasoning: true,
  },
  {
    id: "@cf/moonshotai/kimi-k2.6",
    label: "Kimi K2.6",
    vendor: "Moonshot AI",
    tagline: "Frontier reasoning · 262K context — best for deep analysis",
    contextK: 262,
    reasoning: true,
  },
  {
    id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    label: "Llama 3.3 70B",
    vendor: "Meta",
    tagline: "Fast & reliable — the automatic fallback",
    contextK: 24,
    badge: "fallback",
    reasoning: false,
  },
  {
    id: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
    label: "DeepSeek R1 32B",
    vendor: "DeepSeek",
    tagline: "Strong step-by-step reasoning · 80K context",
    contextK: 80,
    reasoning: true,
  },
  {
    id: "@cf/qwen/qwq-32b",
    label: "Qwen QwQ 32B",
    vendor: "Qwen",
    tagline: "Reasoning-tuned, competitive on hard problems",
    contextK: 24,
    reasoning: true,
  },
  {
    id: "@cf/mistralai/mistral-small-3.1-24b-instruct",
    label: "Mistral Small 3.1",
    vendor: "Mistral",
    tagline: "Efficient generalist with tool calling",
    contextK: 128,
    reasoning: false,
  },
];

const ALLOWED = new Set(CHAT_MODELS.map((m) => m.id));

export function isAllowedModel(id: string | undefined | null): id is string {
  return !!id && ALLOWED.has(id);
}

export const DEFAULT_MODEL = "dynamic/mydefaultroute";
export const FALLBACK_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
