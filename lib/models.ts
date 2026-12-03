import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";

// Model ids live ONLY in this file. Check current free model names in each provider console
// (Groq: GET /openai/v1/models; Z.ai: docs.z.ai pricing page, "Free" models).
const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });
// Z.ai uses JSON mode (response_format json_object), not a strict schema: generateStructured puts the
// JSON Schema in the system prompt and zod validates the answer.
const zai = createOpenAICompatible({
  name: "zai",
  baseURL: "https://api.z.ai/api/paas/v4",
  apiKey: process.env.ZAI_API_KEY,
  includeUsage: true,
});

// Free tier: gemini-3.8-flash allows only 5 requests/min, too few for one pipeline run (4+ parallel calls).
export const geminiFlash = google("gemini-3.1-flash-lite");
export const groqFast = groq("openai/gpt-oss-20b");
export const groqBig = groq("openai/gpt-oss-120b");
// Each Groq model has its own per-minute and per-day limits: a third one keeps Groq usable when the
// gpt-oss daily quotas run out. (The other free Groq models are speech, safety classifiers or 4k context.)
export const groqQwen = groq("qwen/qwen3.8-27b");
// Z.ai's free GLM model, when ZAI_API_KEY is set (1.2 s in tests; the free glm-4.7-flash answered in 87 s,
// over the 60 s call timeout).
export const zaiFlash = zai.chatModel("glm-4.5-flash");

// Embeddings run locally (transformers.js, lib/rag/embed.ts): no API key, no quota. Gemini embeddings now
// need billing, and Z.ai's API has no embedding model. Changing the model requires `npm run build-kb`
// (the store refuses an index built with another model).
export const EMBEDDING_MODEL = "Xenova/multilingual-e5-small"; // 384 dims, French + English, ~120 MB once

// Groq reasoning effort per model (each model accepts its own values).
const REASONING_EFFORT: Record<string, "none" | "default" | "low"> = {
  "openai/gpt-oss-20b": "low",
  "openai/gpt-oss-120b": "low",
  "qwen/qwen3.8-27b": "none", // structured extraction does not need its thinking mode
};

// Optional providers join the chains only when their key is set (no 401 on every call otherwise).
const glm = process.env.ZAI_API_KEY ? [zaiFlash] : [];

// Routing table: first = preferred, the next ones are tried when a call fails (timeout, rate limit, invalid JSON).
// The Groq gpt-oss models first, then GLM (it missed obvious edits and hits 429 on parallel calls, so it is
// not first), then Qwen, then Gemini (slow free tier). GLM stays first for the Structurer, where it did well.
// OpenRouter was tried and removed: its free models failed real pipeline calls even in JSON mode.
const fromGroqFast = [groqFast, groqBig, ...glm, groqQwen, geminiFlash];
const fromGroqBig = [groqBig, groqFast, ...glm, groqQwen, geminiFlash];
export const MODELS = {
  analyst: fromGroqFast,
  editor: fromGroqFast,
  consistency: fromGroqBig, // fact extraction, missing-info check, knowledge-base judging
  structurer: [...glm, groqFast, groqBig, groqQwen, geminiFlash],
  reporter: fromGroqFast,
  // The Verifier checks a finding with another provider than the one that produced it: verifierModels
  // moves the producer's own models to the end of this list.
  verifier: fromGroqBig,
  ask: fromGroqBig, // /api/ask: KB gate + answer
  evalJudge: fromGroqBig, // npm run eval only
};

/** Per LLM call. On timeout (or any error) callWithFallback moves on to the next model. */
export const LLM_TIMEOUT_MS = 60_000;

/**
 * One model attempt for one step of an agent; shown in the agent trace. `tokens` is the provider's
 * count when it answered, otherwise the estimate used by the rate limiter (input + max output).
 */
export type ModelUse = {
  step: string;
  model: string;
  provider: Provider;
  ms: number;
  tokens?: number;
  error?: string;
  /** Not called: the circuit breaker marked the model unavailable (error says until when). */
  skipped?: boolean;
};
export type OnModel = (use: ModelUse) => void;

export type Provider = "groq" | "gemini" | "zai";
/** From the SDK model's provider id ("groq.chat", "google.generative-ai", "zai.chat"). */
export const providerOf = (m: LanguageModel): Provider => {
  const id = typeof m === "string" ? m : (m.provider ?? "");
  return id.startsWith("google") ? "gemini" : id.startsWith("zai") ? "zai" : "groq";
};

// Providers called in JSON mode (json_object): they get the schema as text and zod checks the answer.
const JSON_MODE = new Set<Provider>(["zai"]);
/** The instruction that stands in for a strict schema on JSON-mode providers. */
export const schemaInstruction = (schema: z.ZodType) =>
  `Answer with ONLY one JSON object, no other text, that matches this JSON Schema exactly (all properties required):
${JSON.stringify(z.toJSONSchema(schema))}`;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const statusOf = (e: unknown) => (e as { statusCode?: number }).statusCode;
/** "429 Rate limit reached… try again in 6.8s": the status code in front, so the trace shows it. */
export const errorText = (e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  return statusOf(e) ? `${statusOf(e)} ${message}` : message;
};

const MAX_HINTED_WAIT_S = 10;
const isRateLimit = (e: unknown) => statusOf(e) === 429 || /rate limit/i.test(e instanceof Error ? e.message : "");

/** The provider's "try again in 1h2m3.5s" / "retry in 450ms" hint, in milliseconds; null without one. */
export function retryHintMs(message: string): number | null {
  const hint = message.match(/(?:try again|retry) in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)(ms|s))?/i);
  if (!hint || !(hint[1] || hint[2] || hint[3])) return null;
  const seconds = Number(hint[1] ?? 0) * 3600 + Number(hint[2] ?? 0) * 60 + Number(hint[3] ?? 0) / (hint[4] === "ms" ? 1000 : 1);
  return Math.ceil(seconds * 1000);
}

/**
 * How long to wait before the one retry on the same model, or null to fall back right away.
 * 429: the provider's "try again in Xs" when X ≤ 10 s (longer: fall back now), 2 s without a hint.
 * 503 / "high demand": 3 s. Anything else (401, 413 too large, invalid JSON, timeout): no retry.
 */
export function retryDelayMs(e: unknown): number | null {
  const message = e instanceof Error ? e.message : "";
  if (isRateLimit(e)) {
    const hint = retryHintMs(message);
    if (hint === null) return 2_000;
    return hint <= MAX_HINTED_WAIT_S * 1000 ? hint + 250 : null;
  }
  if (statusOf(e) === 503 || /high demand|overloaded/i.test(message)) return 3_000;
  return null;
}

// Circuit breaker: a model that hit its daily limit (or 3 rate limits within a minute) is skipped by every
// agent until its reset time instead of being called and failing each time.
// shortcut: in-process, per server instance; instances on Vercel each learn the limit once.
const unavailableUntil = new Map<string, number>();
const recentRateLimits = new Map<string, number[]>();
const REPEATED_429S = 3;
const DAILY_LIMIT_DEFAULT_MS = 3_600_000; // daily limit without a reset hint: check again in an hour
const REPEATED_DEFAULT_MS = 60_000;

/** Updates the breaker after a failed call. Returns the time until which the model is now skipped, if any. */
export function tripBreaker(modelId: string, e: unknown, now = Date.now()): number | undefined {
  if (!isRateLimit(e)) return undefined;
  const message = e instanceof Error ? e.message : "";
  const hint = retryHintMs(message);
  if (/per day|\bTPD\b|\bRPD\b|daily/i.test(message)) {
    unavailableUntil.set(modelId, now + (hint ?? DAILY_LIMIT_DEFAULT_MS));
  } else {
    const recent = [...(recentRateLimits.get(modelId) ?? []).filter((t) => t > now - 60_000), now];
    recentRateLimits.set(modelId, recent);
    if (recent.length >= REPEATED_429S) unavailableUntil.set(modelId, now + Math.max(hint ?? 0, REPEATED_DEFAULT_MS));
  }
  return unavailableUntil.get(modelId);
}

/** The time until which the breaker skips `modelId`, or undefined when it is available. */
export function skippedUntil(modelId: string, now = Date.now()): number | undefined {
  const until = unavailableUntil.get(modelId);
  if (until && until > now) return until;
  unavailableUntil.delete(modelId);
  return undefined;
}

/** Tests only: forget every breaker state. */
export const resetBreakers = () => (unavailableUntil.clear(), recentRateLimits.clear());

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
export const verifierModels = (producer: Provider | undefined) => [
  ...MODELS.verifier.filter((m) => providerOf(m) !== producer),
  ...MODELS.verifier.filter((m) => providerOf(m) === producer), // same provider only as a last resort
];

const clockTime = (t: number) => new Date(t).toISOString().slice(11, 16) + " UTC";

/**
 * Tries each model in order until one answers; reports every attempt, failed ones with their error
 * (status code first). A 429 / 503 gets one retry on the same model after `retryDelayMs` before moving on.
 * A model the circuit breaker marked unavailable is skipped (reported with `skipped: true`), not called.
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
    const base = { step, model: modelName(model), provider: providerOf(model) };
    const until = skippedUntil(base.model);
    if (until) {
      lastError = new Error(`${base.model} unavailable until ${clockTime(until)} (rate limit)`);
      onModel({ ...base, ms: 0, skipped: true, error: `skipped: unavailable until ${clockTime(until)}` });
      continue;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const start = Date.now();
      try {
        const result = await call(model);
        onModel({ ...base, ms: Date.now() - start, tokens: tokensOf() });
        return result;
      } catch (e) {
        lastError = e;
        onModel({ ...base, ms: Date.now() - start, tokens: tokensOf(), error: errorText(e) });
        if (tripBreaker(base.model, e)) break; // daily limit or repeated 429s: no retry, skip it from now on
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
  {
    system,
    prompt,
    schema,
    maxOutputTokens,
    emptyIf,
  }: {
    system: string;
    prompt: string;
    schema: z.ZodType<T>;
    maxOutputTokens: number;
    /** Says why a schema-valid answer is still empty (e.g. "no fields"); the attempt then counts as failed. */
    emptyIf?: (output: T) => string | false;
  },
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
        // JSON-mode providers do not receive the schema: it goes in the system prompt instead.
        system: JSON_MODE.has(providerOf(model)) ? `${system}

${schemaInstruction(schema)}` : system,
        prompt,
        output: Output.object({ schema }),
        providerOptions: {
          // gpt-oss counts its reasoning in the output tokens; low effort keeps calls within the budget.
          groq: { reasoningEffort: REASONING_EFFORT[id] ?? "default" },
          zai: { thinking: { type: "disabled" } }, // GLM thinks by default: slower, and not needed here
        },
      });
      tokens = result.usage.totalTokens ?? estimate;
      if (entry) entry.tokens = tokens; // the ledger keeps the real count once known
      // A valid but empty answer (a model that "gave up") falls back to the next model like an error.
      const empty = emptyIf?.(result.output);
      if (empty) throw new Error(`Empty output: ${empty}`);
      return result.output;
    },
    sleep,
    () => tokens,
  );
}
