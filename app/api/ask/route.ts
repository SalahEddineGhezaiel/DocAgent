import { ask } from "@/lib/ask";
import { askRequestSchema } from "@/lib/schemas";
import { formatEmbeddingStats } from "@/lib/rag/embed";

export const maxDuration = 120;

// POST { question, text, knowledgeBase? } -> AskResult (see README.md, "How to integrate").
export async function POST(req: Request) {
  const body = askRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return Response.json(
      { error: `Invalid request: ${body.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` },
      { status: 400 },
    );
  }
  try {
    const result = await ask(body.data);
    console.info(`[ask] ${formatEmbeddingStats()} (totals for this server instance)`);
    return Response.json(result);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
