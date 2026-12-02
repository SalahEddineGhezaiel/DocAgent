import { runPipeline, type StreamMessage } from "@/lib/orchestrator";
import { analyzeRequestSchema } from "@/lib/schemas";
import { formatEmbeddingStats } from "@/lib/rag/embed";

export const maxDuration = 300;

// Streams NDJSON: {type:"progress", agent, status, ms?, count?, error?}* then {type:"result", result} or {type:"error", error}.
// Format documented in README.md ("How to integrate").
export async function POST(req: Request) {
  const body = analyzeRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: `Invalid request: ${body.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` }, { status: 400 });
  }
  const { text, ...options } = body.data;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: StreamMessage) => controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      try {
        const result = await runPipeline(text, (e) => send({ type: "progress", ...e }), options);
        send({ type: "result", result });
        console.info(`[analyze] ${formatEmbeddingStats()} (totals for this server instance)`);
      } catch (e) {
        send({ type: "error", error: e instanceof Error ? e.message : String(e) });
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache" },
  });
}
