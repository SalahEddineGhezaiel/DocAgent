import { generateText, Output } from "ai";
import { MODELS, LLM_TIMEOUT_MS } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { structurerLlmSchema, type Analysis, type Block, type Structured } from "../schemas.ts";

const SYSTEM = `You extract the key information of a document as structured data. You receive the document type and the document split into blocks.
Choose a snake_case schemaName for the document type (e.g. meeting_report) and 5 to 15 snake_case English field keys that suit this type (people, dates, places, amounts, owners, deadlines...).
Values: exact dates as ISO 8601 (YYYY-MM-DD), amounts and counts as numbers, lists as arrays of strings, null when an expected field is absent.
If the document states several values for the same field, use the final decided one.
Keep text values in the document's language.`;

export async function structurer(blocks: Block[], analysis: Analysis): Promise<Structured> {
  const { output } = await generateText({
    model: MODELS.structurer,
    timeout: LLM_TIMEOUT_MS,
    system: SYSTEM,
    prompt: `Document type: ${analysis.docType}\n\n${formatBlocks(blocks)}`,
    output: Output.object({ schema: structurerLlmSchema }),
  });
  return { schemaName: output.schemaName, fields: Object.fromEntries(output.fields.map((f) => [f.key, f.value])) };
}
