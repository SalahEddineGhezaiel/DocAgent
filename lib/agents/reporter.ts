import { generateText, Output } from "ai";
import { MODELS, LLM_TIMEOUT_MS } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { reportLlmSchema, type Block, type Edit, type Issue, type Report } from "../schemas.ts";

const SYSTEM = `You summarize a document for a busy reader. You receive the document split into blocks and the problems found in it.
Return: tldr (one sentence), summary (one short paragraph), keyPoints (3 to 6 short bullet points).
Mention the most important problems, if any, in the summary.
If some checks failed, do not claim the document has no problems.
Answer in the output language.`;

export async function reporter(
  blocks: Block[],
  edits: Edit[],
  issues: Issue[],
  failedChecks: string[],
  outputLanguage: string,
): Promise<Report> {
  const problems = issues.map((i) => `- (${i.severity}) ${i.kind}: ${i.description}`).join("\n") || "none";
  const { output } = await generateText({
    model: MODELS.reporter,
    timeout: LLM_TIMEOUT_MS,
    system: SYSTEM,
    prompt:
      `Output language: ${outputLanguage}\n\n${formatBlocks(blocks)}\n\n` +
      `Problems found:\n${problems}\nWriting fixes suggested: ${edits.length}\n` +
      `Checks that failed (results unknown): ${failedChecks.join(", ") || "none"}`,
    output: Output.object({ schema: reportLlmSchema }),
  });
  return output;
}
