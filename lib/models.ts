import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, Output, type LanguageModel } from "ai";
import type { z } from "zod";

// Model ids live ONLY in this file. Check current free model names in each provider console
// (Groq: GET /openai/v1/models; OpenRouter: GET /api/v1/models, ids ending in ":free").
const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });
const openrouter = createOpenAICompatible({
  name: "openrouter",
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: process.env.OPENROUTER_API_KEY,
  supportsStructuredOutputs: true,
  includeUsage: true,
});

// Free tier: gemini-3.8-flash allows only 5 requests/min, too few for one pipeline run (4+ parallel calls).
export const geminiFlash = google("gemini-3.1-flash-lite");
export const groqFast = groq("openai/gpt-oss-20b");
export const groqBig = groq("openai/gpt-oss-120b");
// Each Groq model has its own per-minute and per-day limits: a third one keeps Groq usable when the
// gpt-oss daily quotas run out. (The other free Groq models are speech, safety classifiers or 4k context.)
export const groqQwen = groq("qwen/qwen3.8-27b");
// Last resort for every agent: a free OpenRouter model with structured outputs (slow, shared capacity).
export const openrouterFree = openrouter.chatModel("nvidia/nemotron-3.5-super-vl:free");
export const geminiEmbedding = google.embedding("gemini-embedding-001");
// 768 of the model's 3072 dims: plenty for retrieval and keeps data/kb-index.json small.
// Changing the model or size requires `npm run build-kb`.
export const EMBEDDING_DIMENSIONS = 768;

// Groq reasoning effort per model (each model accepts its own values).
const REASONING_EFFORT: Record<string, "none" | "default" | "low"> = {
  "openai/gpt-oss-20b": "low",
  "openai/gpt-oss-120b": "low",
  "qwen/qwen3.8-27b": "none", // structured extraction does not need its thinking mode
};

// Without OPENROUTER_API_KEY the last resort is left out instead of failing with 401 on every chain.
const lastResort = process.env.OPENROUTER_API_KEY ? [openrouterFree] : [];

// Routing table: first = preferred, the next ones are tried when a call fails (timeout, rate limit, invalid JSON).
// Groq first wherever it does the job: Gemini free tier is slow and has low per-minute limits. Groq rate
// limits are per model, so the other Groq models are tried before Gemini; OpenRouter comes last.
const fromGroqFast = [groqFast, groqBig, groqQwen, geminiFlash, ...lastResort];
const fromGroqBig = [groqBig, groqFast, groqQwen, geminiFlash, ...lastResort];
export const MODELS = {
  analyst: fromGroqFast,
  editor: fromGroqFast, // Gemini was the slowest step (12–52 s)
  consistency: fromGroqBig, // fact extraction, missing-info check, knowledge-base judging
  structurer: fromGroqFast,
  reporter: fromGroqFast,
  // The Verifier checks a finding with another provider than the one that produced it.
  verifierForGroq: [geminiFlash, groqBig, groqFast, groqQwen, ...lastResort],
  verifierForGemini: fromGroqBig,
  ask: fromGroqBig, // /api/ask: KB gate + answer
  evalJudge: fromGroqBig, // npm run eval only
  embeddings: geminiEmbedding,
};

/** Per LLM call. On timeout (or any error) callWithFallback moves on to the next model. */
export const LLM_TIMEOUT_MS = 60_000;

/**
 * One model attempt for one step of an agent; shown in the agent trace. `tokens` is the provider's
 * count when it answered, otherwise the estimate used by the rate limiter (input + max output).
 */
export type ModelUse = { step: string; model: string; provider: Provider; ms: number; tokens?: number; error?: string };
export type OnModel = (use: ModelUse) => void;

export type Provider = "groq" | "gemini" | "openrouter";
/** From the SDK model's provider id ("groq.chat", "google.generative-ai", "openrouter.chat"). */
export const providerOf = (m: LanguageModel): Provider => {
  const id = typeof m === "string" ? m : (m.provider ?? "");
  return id.startsWith("google") ? "gemini" : id.startsWith("groq") ? "groq" : "openrouter";
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const statusOf = (e: unknown) => (e as { statusCode?: number }).statusCode;
/** "429 Rate limit reached… try again in 6.8s": the status code in front, so the trace shows it. */
export const errorText = (e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  return statusOf(e) ? `${statusOf(e)} ${message}` : message;
};

const MAX_HINTED_WAIT_S = 10;
/**
 * How long to wait before the one retry on the same model, or null to fall back right away.
 * 429: the provider's "try again in Xs" when X ≤ 10 s (longer: fall back now), 2 s without a hint.
 * 503 / "high demand": 3 s. Anything else (401, 413 too large, invalid JSON, timeout): no retry.
 */
export function retryDelayMs(e: unknown): number | null {
  const message = e instanceof Error ? e.message : "";
  const status = statusOf(e);
  if (status === 429 || /rate limit/i.test(message)) {
    const hint = message.match(/(?:try again|retry) in (?:(\d+)m)?([\d.]+)(ms|s)\b/i);
    if (!hint) return 2_000;
    const seconds = Number(hint[1] ?? 0) * 60 + Number(hint[2]) / (hint[3] === "ms" ? 1000 : 1);
    return seconds <= MAX_HINTED_WAIT_S ? Math.ceil(seconds * 1000) + 250 : null;
  }
  if (status === 503 || /high demand|overloaded/i.test(message)) return 3_000;
  return null;
}

// Per-model token budget (Groq free tier: 8 000 tokens/min per model). Calls that would exceed it wait in
// this queue instead of all firing at once; each entry is corrected to the real usage once the call returns.
// shortcut: in-process, per server instance; instances on Vercel do not see each other's usage.
export const TPM_BUDGET = 7_000;
const MAX_QUEUE_WAIT_MS = 20_000; // waiting longer than this: fall back to the next model instead
const ledger = new Map<string, { at: number; tokens: number }[]>();

/**
 * Reserves `tokens` for `modelId`, waiting if needed; returns the ledger entry. Like Groq's limiter, the
 * budget refills continuously: a call's tokens count fully when it starts and fade out over the next minute.
 */
export async function reserveTokens(modelId: string, tokens: number, clock = { now: Date.now, wait: sleep }) {
  // Worded without "rate limit" on purpose: retryDelayMs must not retry these on the same model.
  if (tokens > TPM_BUDGET) throw new Error(`Token budget: request (~${tokens} tokens) is larger than ${modelId}'s per-minute budget`);
  const entries = ledger.get(modelId) ?? ledger.set(modelId, []).get(modelId)!;
  let waited = 0;
  for (;;) {
    const now = clock.now();
    while (entries.length && entries[0].at <= now - 60_000) entries.shift();
    const used = entries.reduce((n, e) => n + e.tokens * (1 - (now - e.at) / 60_000), 0);
    if (used + tokens <= TPM_BUDGET) {
      const entry = { at: now, tokens };
      entries.push(entry);
      return entry;
    }
    // Time for the excess to refill at the current fade rate (the loop re-checks after waiting).
    const fadePerMs = entries.reduce((n, e) => n + e.tokens, 0) / 60_000;
    const delay = Math.ceil((used + tokens - TPM_BUDGET) / fadePerMs);
    if (waited + delay > MAX_QUEUE_WAIT_MS) {
      throw new Error(`Token budget: ${modelId} would exceed ~${TPM_BUDGET} tokens/min for over ${MAX_QUEUE_WAIT_MS / 1000} s`);
    }
    await clock.wait(delay);
    waited += delay;
  }
}

const modelName = (m: LanguageModel) => (typeof m === "string" ? m : m.modelId);

/** Findings made by Gemini are judged Groq-first; findings made by Groq or OpenRouter, Gemini-first. */
export const verifierModels = (producer: Provider | undefined) =>
  producer === "gemini" ? MODELS.verifierForGemini : MODELS.verifierForGroq;

/**
 * Tries each model in order until one answers; reports every attempt, failed ones with their error
 * (status code first). A 429 / 503 gets one retry on the same model after `retryDelayMs` before moving on.
 * `tokensOf` lets the caller attach a token count to the attempt it reports.
 */
export async function callWithFallback<T>(
  models: LanguageModel[],
  step: string,
  onModel: OnModel,
  call: (model: LanguageModel) => Promise<T>,
  wait: (ms: number) => Promise<void> = sleep,
  tokensOf: () => number | undefined = () => undefined,
): Promise<T> {
  let lastError: unknown = new Error(`No model configured for ${step}`);
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const start = Date.now();
      try {
        const result = await call(model);
        onModel({ step, model: modelName(model), provider: providerOf(model), ms: Date.now() - start, tokens: tokensOf() });
        return result;
      } catch (e) {
        lastError = e;
        const use = { step, model: modelName(model), provider: providerOf(model), ms: Date.now() - start };
        onModel({ ...use, tokens: tokensOf(), error: errorText(e) });
        const delay = attempt === 0 ? retryDelayMs(e) : null;
        if (delay === null) break;
        await wait(delay);
      }
    }
  }
  throw lastError;
}

/**
 * One structured LLM call with fallback: the zod-validated output is read inside the attempt,
 * so invalid JSON or a schema mismatch moves on to the next model like a timeout does.
 * Groq calls go through the per-model token budget; `maxOutputTokens` caps the answer (and counts
 * toward Groq's per-minute limit, so keep it close to what the step needs).
 */
export function generateStructured<T>(
  models: LanguageModel[],
  step: string,
  onModel: OnModel,
  { system, prompt, schema, maxOutputTokens }: { system: string; prompt: string; schema: z.ZodType<T>; maxOutputTokens: number },
): Promise<T> {
  // Input at ~3.5 characters per token, plus the JSON schema, plus the usual answer size: Groq counts the
  // tokens actually used (its errors report ~input), not the output cap, so the cap is not reserved in full.
  const estimate = Math.ceil((system.length + prompt.length) / 3.5) + 300 + Math.min(maxOutputTokens, 800);
  let tokens: number | undefined;
  return callWithFallback(
    models,
    step,
    onModel,
    async (model) => {
      const id = modelName(model);
      tokens = estimate;
      const entry = providerOf(model) === "groq" ? await reserveTokens(id, estimate) : null;
      const result = await generateText({
        model,
        timeout: LLM_TIMEOUT_MS,
        maxRetries: 0, // the SDK's own backoff could wait out the whole timeout; callWithFallback decides retries
        maxOutputTokens,
        system,
        prompt,
        output: Output.object({ schema }),
        // gpt-oss counts its reasoning in the output tokens; low effort keeps calls within the budget.
        providerOptions: { groq: { reasoningEffort: REASONING_EFFORT[id] ?? "default" } },
      });
      tokens = result.usage.totalTokens ?? estimate;
      if (entry) entry.tokens = tokens; // the ledger keeps the real count once known
      return result.output;
    },
    sleep,
    () => tokens,
  );
}
