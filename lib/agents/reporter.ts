import { MODELS, generateStructured, type OnModel } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { reportLlmSchema, type Block, type Edit, type Issue, type Report } from "../schemas.ts";

const SYSTEM = `You summarize a document for a busy reader. You receive the document split into blocks and the problems found in it.
Return: tldr (one sentence), summary (one short paragraph), keyPoints (3 to 6 short bullet points).
Mention the most important problems, if any, in the summary.
State only what the document or the listed problems say: no outside knowledge, no inferred dates, causes or judgements.
If some checks failed, do not claim the document has no problems.
Answer in the output language.`;

export function reporter(
  blocks: Block[],
  edits: Edit[],
  issues: Issue[],
  failedChecks: string[],
  outputLanguage: string,
  onModel: OnModel,
  avoid: string[] = [], // statements the Verifier found unsupported in a previous attempt
): Promise<Report> {
  const problems = issues.map((i) => `- (${i.severity}) ${i.kind}: ${i.description}`).join("\n") || "none";
  return generateStructured(MODELS.reporter, "summary", onModel, {
    system: SYSTEM,
    prompt:
      `Output language: ${outputLanguage}\n\n${formatBlocks(blocks)}\n\n` +
      `Problems found:\n${problems}\nWriting fixes suggested: ${edits.length}\n` +
      `Checks that failed (results unknown): ${failedChecks.join(", ") || "none"}` +
      (avoid.length
        ? `\n\nA reviewer found these earlier statements unsupported by the document; do not repeat their claims:\n${avoid.map((a) => `- ${a}`).join("\n")}`
        : ""),
    schema: reportLlmSchema, maxOutputTokens: 1500,
    emptyIf: (o) => (!o.tldr.trim() || !o.summary.trim()) && "empty summary",
  });
}
