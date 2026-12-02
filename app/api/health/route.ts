import { connection } from "next/server";

// GET /api/health -> { ok, keys: { gemini, groq } }: whether each API key is set. No AI calls, no key values.
export async function GET() {
  await connection(); // read env at request time, not at build time (cacheComponents would prerender this)
  const keys = { gemini: Boolean(process.env.GEMINI_API_KEY), groq: Boolean(process.env.GROQ_API_KEY) };
  return Response.json({ ok: keys.gemini && keys.groq, keys }, { status: keys.gemini && keys.groq ? 200 : 503 });
}
