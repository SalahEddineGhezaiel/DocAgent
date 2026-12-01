import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";

// Model ids live ONLY in this file. Check current free model names in each provider console.
const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });

// Free tier: gemini-3.8-flash allows only 5 requests/min, too few for one pipeline run (4+ parallel calls).
export const geminiFlash = google("gemini-3.1-flash-lite");
export const groqFast = groq("openai/gpt-oss-20b");
export const groqBig = groq("openai/gpt-oss-120b");

// shortcut: one model per agent; Phase 6 turns each entry into an ordered fallback list (callWithFallback).
// At most 3 Gemini calls run at once (Editor + Consistency's 2), to stay under free-tier per-minute limits.
export const MODELS = {
  analyst: groqFast,
  editor: geminiFlash,
  consistency: geminiFlash,
  structurer: groqFast,
  reporter: groqFast,
};

export const LLM_TIMEOUT_MS = 60_000;
