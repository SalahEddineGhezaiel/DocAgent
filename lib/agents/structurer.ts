import { MODELS, generateStructured, type OnModel } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { structurerLlmSchema, type Analysis, type Block, type Structured } from "../schemas.ts";

const SYSTEM = `You extract the key information of a document as structured data. You receive the document type and the document split into blocks.
Choose a snake_case schemaName for the document type (e.g. meeting_report).
If a list of fields is given, use exactly those keys and no others. Otherwise choose 5 to 15 snake_case English field keys that suit this type (people, dates, places, amounts, owners, deadlines...).
Values: exact dates as ISO 8601 (YYYY-MM-DD), amounts and counts as numbers, lists as arrays of strings, null when an expected field is absent.
If the document states several values for the same field, use the final decided one.
Keep text values in the document's language.`;

// `fields` empty = let the model pick keys for the detected docType.
export async function structurer(
  blocks: Block[],
  analysis: Analysis,
  onModel: OnModel,
  fields: string[] = [],
): Promise<Structured> {
  const output = await generateStructured(MODELS.structurer, "fields", onModel, {
    system: SYSTEM,
    prompt: `Document type: ${analysis.docType}\nFields: ${fields.join(", ") || "(choose them)"}\n\n${formatBlocks(blocks)}`,
    schema: structurerLlmSchema, maxOutputTokens: 1500,
    emptyIf: (o) => o.fields.every((f) => f.value === null || f.value === "" || (Array.isArray(f.value) && !f.value.length)) && "no field values",
  });
  const got = Object.fromEntries(output.fields.map((f) => [f.key, f.value]));
  // Requested fields: exactly those keys, in that order, null when the model skipped one.
  return {
    schemaName: output.schemaName,
    fields: fields.length ? Object.fromEntries(fields.map((k) => [k, got[k] ?? null])) : got,
  };
}
