import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { generateText, Output, type LanguageModel } from "ai";
import type { z } from "zod";

// Model ids live ONLY in this file. Check current free model names in each provider console.
const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });

// Free tier: gemini-3.8-flash allows only 5 requests/min, too few for one pipeline run (4+ parallel calls).
export const geminiFlash = google("gemini-3.1-flash-lite");
export const groqFast = groq("openai/gpt-oss-20b");
export const groqBig = groq("openai/gpt-oss-120b");
export const geminiEmbedding = google.embedding("gemini-embedding-001");
// 768 of the model's 3072 dims: plenty for retrieval and keeps data/kb-index.json small.
// Changing the model or size requires `npm run build-kb`.
export const EMBEDDING_DIMENSIONS = 768;

// Routing table: first = preferred, the next ones are tried when a call fails (timeout, rate limit, invalid JSON).
// Groq first wherever it does the job: Gemini free tier is slow and has low per-minute limits. Groq rate
// limits are per model, so the other Groq model is tried before Gemini.
const fromGroqFast = [groqFast, groqBig, geminiFlash];
const fromGroqBig = [groqBig, groqFast, geminiFlash];
export const MODELS = {
  analyst: fromGroqFast,
  editor: fromGroqFast, // Gemini was the slowest step (12–52 s)
  consistency: fromGroqBig, // fact extraction, missing-info check, knowledge-base judging
  structurer: fromGroqFast,
  reporter: fromGroqFast,
  // The Verifier checks a finding with the other model family than the one that produced it.
  verifierForGroq: [geminiFlash, groqBig, groqFast],
  verifierForGemini: fromGroqBig,
  ask: fromGroqBig, // /api/ask: KB gate + answer
  evalJudge: fromGroqBig, // npm run eval only
  embeddings: geminiEmbedding,
};

/** Wait before the one retry of a model that answered 429 / 503 ("high demand"). */
export const TRANSIENT_RETRY_MS = 2_000;
// Rate limits and overload are worth one quick retry on the same model before falling back.
const isTransient = (e: unknown) => {
  const status = (e as { statusCode?: number }).statusCode;
  return status === 429 || status === 503 || /high demand|overloaded|rate limit/i.test(e instanceof Error ? e.message : "");
};

/** Per LLM call. On timeout (or any error) callWithFallback moves on to the next model. */
export const LLM_TIMEOUT_MS = 60_000;

/** One model attempt for one step of an agent; shown in the agent trace. */
export type ModelUse = { step: string; model: string; ms: number; error?: string };
export type OnModel = (use: ModelUse) => void;

const modelName = (m: LanguageModel) => (typeof m === "string" ? m : m.modelId);

export type Family = "gemini" | "groq";
/** The family of a model id as the trace reports it (e.g. "gemini-3.1-flash-lite", "openai/gpt-oss-20b"). */
export const familyOf = (modelId: string | undefined): Family => (modelId?.startsWith("gemini") ? "gemini" : "groq");
export const verifierModels = (producer: Family) => (producer === "gemini" ? MODELS.verifierForGemini : MODELS.verifierForGroq);

/**
 * Tries each model in order until one answers; reports every attempt, failed ones with their error.
 * A 429 / 503 gets one retry on the same model after `retryMs` before moving on.
 */
export async function callWithFallback<T>(
  models: LanguageModel[],
  step: string,
  onModel: OnModel,
  call: (model: LanguageModel) => Promise<T>,
  retryMs = TRANSIENT_RETRY_MS,
): Promise<T> {
  let lastError: unknown = new Error(`No model configured for ${step}`);
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const start = Date.now();
      try {
        const result = await call(model);
        onModel({ step, model: modelName(model), ms: Date.now() - start });
        return result;
      } catch (e) {
        lastError = e;
        onModel({ step, model: modelName(model), ms: Date.now() - start, error: e instanceof Error ? e.message : String(e) });
        if (attempt > 0 || !isTransient(e)) break;
        await new Promise((r) => setTimeout(r, retryMs));
      }
    }
  }
  throw lastError;
}

/**
 * One structured LLM call with fallback: the zod-validated output is read inside the attempt,
 * so invalid JSON or a schema mismatch moves on to the next model like a timeout does.
 */
export function generateStructured<T>(
  models: LanguageModel[],
  step: string,
  onModel: OnModel,
  { system, prompt, schema }: { system: string; prompt: string; schema: z.ZodType<T> },
): Promise<T> {
  return callWithFallback(models, step, onModel, async (model) => {
    // maxRetries 0: the SDK's own backoff could wait out the whole timeout; callWithFallback decides retries.
    const result = await generateText({ model, timeout: LLM_TIMEOUT_MS, maxRetries: 0, system, prompt, output: Output.object({ schema }) });
    return result.output;
  });
}
