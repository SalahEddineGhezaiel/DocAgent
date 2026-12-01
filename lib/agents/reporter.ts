import { generateText, Output } from "ai";
import { MODELS, LLM_TIMEOUT_MS } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { reportLlmSchema, type Analysis, type Block, type Edit, type Issue, type Report } from "../schemas.ts";

const SYSTEM = `You summarize a document for a busy reader. You receive the document split into blocks and the problems found in it.
Return: tldr (one sentence), summary (one short paragraph), keyPoints (3 to 6 short bullet points).
Mention the most important problems, if any, in the summary.
If some checks failed, do not claim the document has no problems.
Answer in the document's language.`;

const WEIGHT = { high: 10, medium: 5, low: 2 } as const;

// Quality score: start at 100, subtract weighted issues and edits (edits count as low), floor 0.
export function qualityScore(issues: Issue[], edits: Edit[]): number {
  const penalty = issues.reduce((sum, i) => sum + WEIGHT[i.severity], 0) + edits.length * WEIGHT.low;
  return Math.max(0, 100 - penalty);
}

export async function reporter(
  blocks: Block[],
  analysis: Analysis,
  edits: Edit[],
  issues: Issue[],
  failedChecks: string[],
): Promise<Report> {
  const problems = issues.map((i) => `- (${i.severity}) ${i.kind}: ${i.description}`).join("\n") || "none";
  const { output } = await generateText({
    model: MODELS.reporter,
    timeout: LLM_TIMEOUT_MS,
    system: SYSTEM,
    prompt:
      `Document language: ${analysis.language}\n\n${formatBlocks(blocks)}\n\n` +
      `Problems found:\n${problems}\nWriting fixes suggested: ${edits.length}\n` +
      `Checks that failed (results unknown): ${failedChecks.join(", ") || "none"}`,
    output: Output.object({ schema: reportLlmSchema }),
  });
  return output;
}
