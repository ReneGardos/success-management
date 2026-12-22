import { headers } from "next/headers"

/**
 * Talks to a language model through Vercel AI Gateway (OpenAI-compatible endpoint).
 * On Vercel no key is needed: the deployment's own identity token is used. AI_GATEWAY_API_KEY overrides it.
 */
const URL_CHAT = "https://ai-gateway.vercel.sh/v1/chat/completions"

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } }
export type Msg =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string }
export type ToolDef = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }

/** USD per token, used when the gateway does not report the price itself. */
const PRICES: Record<string, [number, number]> = {
  "anthropic/claude-sonnet-5.6": [0.000002, 0.00001],
  "anthropic/claude-haiku-5.5": [0.0000001, 0.0000005],
}
export const MODEL_SMART = process.env.JARVIS_MODEL || "anthropic/claude-sonnet-5.6"
export const MODEL_FAST = process.env.JARVIS_MODEL_FAST || "anthropic/claude-haiku-5.5"

export class AiError extends Error {
  constructor(public code: "auth" | "credit" | "busy" | "other", public status: number, detail: string) { super(detail) }
}

async function token() {
  if (process.env.AI_GATEWAY_API_KEY) return process.env.AI_GATEWAY_API_KEY
  return (await headers()).get("x-vercel-oidc-token") || process.env.VERCEL_OIDC_TOKEN || ""
}

export type Reply = { content: string; toolCalls: ToolCall[]; model: string; input: number; output: number; cost: number }

async function call(model: string, messages: Msg[], tools: ToolDef[], maxTokens: number, signal?: AbortSignal): Promise<Reply> {
  const key = await token()
  if (!key) throw new AiError("auth", 401, "No gateway token")
  const res = await fetch(URL_CHAT, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens, stream: false, ...(tools.length ? { tools, tool_choice: "auto" } : {}) }),
    signal,
    cache: "no-store",
  })
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 400)
    throw new AiError(res.status === 401 ? "auth" : res.status === 402 || res.status === 403 ? "credit" : res.status === 429 || res.status >= 500 ? "busy" : "other", res.status, detail)
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } }
  const m = data.choices?.[0]?.message
  const input = data.usage?.prompt_tokens ?? 0
  const output = data.usage?.completion_tokens ?? 0
  const [pi, po] = PRICES[model] ?? PRICES["anthropic/claude-sonnet-5.6"]
  return { content: m?.content ?? "", toolCalls: m?.tool_calls ?? [], model, input, output, cost: typeof data.usage?.cost === "number" ? data.usage.cost : input * pi + output * po }
}

/** Asks the chosen model; if it is unavailable or not covered by the account, tries the small model once. */
export async function askModel(model: string, messages: Msg[], tools: ToolDef[] = [], maxTokens = 2500, signal?: AbortSignal): Promise<Reply> {
  try {
    return await call(model, messages, tools, maxTokens, signal)
  } catch (e) {
    if (e instanceof AiError && e.code !== "auth" && model !== MODEL_FAST) {
      console.warn(`[jarvis] ${model} failed (${e.status}), trying ${MODEL_FAST}: ${e.message}`)
      return await call(MODEL_FAST, messages, tools, maxTokens, signal)
    }
    throw e
  }
}

/** Health check: does this model answer and use a tool? No fallback, so each model is tested on its own. */
export const pingModel = (model: string) => call(model, [{ role: "user", content: "Hvad er klokken? Brug værktøjet." }], [{ type: "function", function: { name: "klokken", description: "Giver klokken nu", parameters: { type: "object", properties: {}, additionalProperties: false } } }], 300, AbortSignal.timeout(20000))
