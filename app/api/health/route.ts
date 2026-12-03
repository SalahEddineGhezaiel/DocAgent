import { connection } from "next/server";

// GET /api/health -> { ok, keys: { gemini, groq, openrouter } }: whether each API key is set.
// No AI calls, no key values. ok needs Gemini and Groq; OpenRouter is an optional last resort.
export async function GET() {
  await connection(); // read env at request time, not at build time (cacheComponents would prerender this)
  const keys = {
    gemini: Boolean(process.env.GEMINI_API_KEY),
    groq: Boolean(process.env.GROQ_API_KEY),
    openrouter: Boolean(process.env.OPENROUTER_API_KEY),
  };
  const ok = keys.gemini && keys.groq;
  return Response.json({ ok, keys }, { status: ok ? 200 : 503 });
}
