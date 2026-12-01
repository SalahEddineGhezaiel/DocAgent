import { generateText, type LanguageModel } from "ai";
import { geminiFlash, groqFast } from "@/lib/models";

const PROMPT = "Say hello in one short sentence and name the model you are.";

async function ask(model: LanguageModel) {
  const start = Date.now();
  try {
    const { text } = await generateText({ model, prompt: PROMPT });
    return { ok: true, text, ms: Date.now() - start };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - start };
  }
}

export async function GET() {
  const [gemini, groq] = await Promise.all([ask(geminiFlash), ask(groqFast)]);
  return Response.json({ gemini, groq }, { status: gemini.ok && groq.ok ? 200 : 502 });
}
