import { z } from "zod";
import { runPipeline } from "@/lib/orchestrator";

export const maxDuration = 300;

const bodySchema = z.object({ text: z.string().trim().min(1).max(200_000) });

// Streams NDJSON: {type:"progress", agent, status, ms?, count?, error?}* then {type:"result", result} or {type:"error", error}.
export async function POST(req: Request) {
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: "Body must be { text: string } (1 to 200 000 characters)." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      try {
        const result = await runPipeline(body.data.text, (e) => send({ type: "progress", ...e }));
        send({ type: "result", result });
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
