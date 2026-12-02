import { ask } from "@/lib/ask";
import { askRequestSchema } from "@/lib/schemas";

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
    return Response.json(await ask(body.data));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
