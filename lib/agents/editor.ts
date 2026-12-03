import { MODELS, generateStructured, type OnModel } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { editorSchema, type Analysis, type Block, type Edit } from "../schemas.ts";

const SYSTEM = `You are a careful copy editor. You receive a document split into blocks, each prefixed with its id like [b1].
Find real problems only:
- spelling: misspelled words
- grammar: agreement, conjugation, punctuation errors
- clarity: wording a reader could genuinely misunderstand (not wording you would merely phrase differently)
- simplify: sentences of more than about 35 words, or with several nested clauses; split or shorten them
A clear, correct sentence must be left as it is: returning no edits is the right answer for a well-written document.
For each problem return: blockId; kind; original = the exact text copied verbatim from that block (keep it as short as possible, but for "simplify" it may be a whole sentence); suggestion = the replacement for original; reason = one short sentence.
You fix wording only. NEVER change facts or meaning: numbers, amounts, dates, quantities, names and what an event or item is must stay exactly as written, even if they look wrong or contradict another block (other agents handle that).
Do not flag correct text or matters of taste. Do not include the [bN] prefix or the "## " / "- " markers (heading, list item) in original.
Write suggestion in the document's language (it replaces text in the document). Write reason in the output language.`;

// Digit groups as written ("1 200", "20", "2027"), normalized to bare digits and sorted.
const numbers = (s: string) =>
  (s.match(/\d+(?:[\s.,]\d+)*/g) ?? []).map((n) => n.replace(/\D/g, "")).sort().join("|");

// Code guard for the prompt rule: an edit that adds, drops or changes a number/date is a fact change.
export const keepsFacts = (e: Edit) => numbers(e.original) === numbers(e.suggestion);

export async function editor(blocks: Block[], analysis: Analysis, outputLanguage: string, onModel: OnModel): Promise<Edit[]> {
  const output = await generateStructured(MODELS.editor, "edits", onModel, {
    system: SYSTEM,
    prompt: `Document language: ${analysis.language}\nOutput language: ${outputLanguage}\n\n${formatBlocks(blocks)}`,
    schema: editorSchema, maxOutputTokens: 3000,
  });
  const text = new Map(blocks.map((b) => [b.id, b.text]));
  // The UI replaces `original` inside the block, so it must exist there verbatim.
  return output.edits.filter(
    (e) => e.original && e.original !== e.suggestion && text.get(e.blockId)?.includes(e.original) && keepsFacts(e),
  );
}
