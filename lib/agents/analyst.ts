import { MODELS, generateStructured, type OnModel } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { analysisSchema, type Analysis, type Block } from "../schemas.ts";

const SYSTEM = `You are a document analyst. You receive a document split into blocks, each prefixed with its id like [b1].
Identify: the document type, its language, its intended audience, its reading level, its main topics, and its sections.
Document type: pick the closest of the allowed types; use "other" only when none fits.
Each section lists the ids of the blocks it contains; use only ids that appear in the document.
Answer audience, readingLevel, topics and section titles in the document's language.`;

export async function analyst(blocks: Block[], onModel: OnModel): Promise<Analysis> {
  const output = await generateStructured(MODELS.analyst, "analysis", onModel, {
    system: SYSTEM,
    prompt: formatBlocks(blocks),
    schema: analysisSchema, maxOutputTokens: 1500,
    emptyIf: (o) => !o.sections.length && "no sections",
  });
  const ids = new Set(blocks.map((b) => b.id));
  return { ...output, sections: output.sections.map((s) => ({ ...s, blockIds: s.blockIds.filter((id) => ids.has(id)) })) };
}
