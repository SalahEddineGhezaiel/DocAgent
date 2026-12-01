import { generateText, Output } from "ai";
import { MODELS, LLM_TIMEOUT_MS } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import {
  checklistSchema,
  factsSchema,
  missingSchema,
  type Analysis,
  type Block,
  type Fact,
  type Issue,
} from "../schemas.ts";

const FACTS_SYSTEM = `You extract facts from a document split into blocks, each prefixed with its id like [b1].
Extract every checkable claim: amounts, quantities, dates, deadlines, durations, places, people and their roles, decisions.
For each fact return:
- entity: the thing described, a short lowercase name in the document's language (e.g. "stand d'accueil", "festival")
- attribute: the property, a short lowercase name in the document's language (e.g. "budget", "date", "nombre de bénévoles")
- value: the value as written in the text
- blockId: the block it comes from
IMPORTANT: whenever two facts describe the same property of the same thing (even in different sections, even if the values differ), use exactly the same entity and attribute strings, so they can be compared.`;

const CHECKLIST_SYSTEM = `List the fields a complete document of the given type is expected to contain (6 to 10 short field names, in English).`;

const MISSING_SYSTEM = `You check a document for missing information. You receive a checklist of expected fields and the document split into blocks, each prefixed with its id like [b1].
Report:
- each checklist field that is absent, or too vague to act on (e.g. "in two weeks" with no date or place);
- essential information the document's own subject obviously needs but omits (e.g. an event with no date).
Never report information that is present and precise. For each item give a short description, a severity, and the ids of the blocks where it would belong (may be empty).
Write the descriptions in the output language.`;

const CHECKLISTS: Record<string, string[]> = {
  meeting_report: [
    "meeting date",
    "attendees",
    "decisions",
    "action items with an owner",
    "deadline for each action item",
    "next meeting date and place",
    "date of each event or project being planned",
  ],
};

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

// Step 2: same entity+attribute with different values = contradiction. Pure code, no LLM.
export function findContradictions(facts: Fact[]): Issue[] {
  const groups = Map.groupBy(facts, (f) => `${norm(f.entity)}|${norm(f.attribute)}`);
  return [...groups.values()]
    .filter((g) => new Set(g.map((f) => norm(f.value))).size > 1)
    .map((g) => ({
      kind: "contradiction",
      severity: "high",
      description: `${g[0].entity} — ${g[0].attribute}: ${[...new Set(g.map((f) => f.value))].join(" ≠ ")}`,
      blockIds: [...new Set(g.map((f) => f.blockId))],
      evidence: g.map((f) => `[${f.blockId}] ${f.value}`),
      kbSources: [],
    }));
}

async function extractFacts(blocks: Block[]): Promise<Fact[]> {
  const { output } = await generateText({
    model: MODELS.consistency,
    timeout: LLM_TIMEOUT_MS,
    system: FACTS_SYSTEM,
    prompt: formatBlocks(blocks),
    output: Output.object({ schema: factsSchema }),
  });
  const ids = new Set(blocks.map((b) => b.id));
  return output.facts.filter((f) => ids.has(f.blockId));
}

async function findMissing(blocks: Block[], analysis: Analysis, outputLanguage: string): Promise<Issue[]> {
  const checklist =
    CHECKLISTS[analysis.docType] ??
    (
      await generateText({
        model: MODELS.consistency,
        timeout: LLM_TIMEOUT_MS,
        system: CHECKLIST_SYSTEM,
        prompt: `Document type: ${analysis.docType}\nTopics: ${analysis.topics.join(", ")}`,
        output: Output.object({ schema: checklistSchema }),
      })
    ).output.fields;

  const { output } = await generateText({
    model: MODELS.consistency,
    timeout: LLM_TIMEOUT_MS,
    system: MISSING_SYSTEM,
    prompt: `Output language: ${outputLanguage}\nExpected fields: ${checklist.join("; ")}\n\n${formatBlocks(blocks)}`,
    output: Output.object({ schema: missingSchema }),
  });
  const ids = new Set(blocks.map((b) => b.id));
  return output.missing.map((m) => ({
    kind: "missing",
    severity: m.severity,
    description: m.description,
    blockIds: m.blockIds.filter((id) => ids.has(id)),
    evidence: [],
    kbSources: [],
  }));
}

// shortcut: no knowledge-base check (step 4) yet; added with RAG in phase 4.
export async function consistency(blocks: Block[], analysis: Analysis, outputLanguage: string): Promise<Issue[]> {
  const [facts, missing] = await Promise.all([extractFacts(blocks), findMissing(blocks, analysis, outputLanguage)]);
  return [...findContradictions(facts), ...missing];
}
