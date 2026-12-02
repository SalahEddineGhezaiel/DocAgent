import type { z } from "zod";
import { MODELS, generateStructured, type OnModel } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { embedQueries } from "../rag/embed.ts";
import { knowledgeBaseWith, search, type Hit } from "../rag/store.ts";
import type { EmbeddedChunk } from "../rag/chunk.ts";
import {
  checklistSchema,
  factsSchema,
  kbGateSchema,
  kbJudgeSchema,
  missingSchema,
  type Analysis,
  type Block,
  type DocType,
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
- singleValued: true if the attribute can only have one value at a time (age, date, deadline, amount, price, count, duration, place); false if it naturally has several values (skills, tools, languages, attendees, topics, tasks, items of a list). For a multi-valued attribute, return one fact per value.
IMPORTANT: whenever two facts describe the same property of the same thing (even in different sections, even if the values differ), use exactly the same entity and attribute strings, so they can be compared.`;

const CHECKLIST_SYSTEM = `From a document's topics and section titles, infer what kind of document it is and list the fields a complete document of that kind is expected to contain (6 to 10 short field names, in English).`;

const MISSING_SYSTEM = `You check a document for missing information. You receive a checklist of expected fields and the document split into blocks, each prefixed with its id like [b1].
Report:
- each checklist field that is absent, or too vague to act on (e.g. "in two weeks" with no date or place);
- essential information the document's own subject obviously needs but omits (e.g. an event with no date).
Never report information that is present and precise. For each item give a short description, a severity, and the ids of the blocks where it would belong (may be empty).
Write the descriptions in the output language.`;

const KB_SYSTEM = `You check facts from a document against reference documents (rules, policies, the knowledge base).
You receive reference excerpts labeled [kb:id], then numbered facts, each with the ids of the excerpts retrieved for it.
Report a finding only when an excerpt clearly applies to the fact and:
- kind "kb_conflict": the fact violates or contradicts it (e.g. a deadline later than the rule allows, a count above a maximum);
- kind "missing": it requires something about the fact that the document does not state (e.g. a required property of a venue).
A value within an allowed limit is NOT a conflict. Ignore excerpts that do not apply to the fact. Report each problem once.
For each finding return: factIndex, kind, severity, description (state the document's value and what the reference says), kbIds (the supporting excerpt ids, without "kb:").
Write the descriptions in the output language.`;

const KB_GATE_SYSTEM = `You decide whether reference documents (rules, policies) apply to a document.
For each reference source, answer applies = true only if it governs or describes the same subject as the document: the same event, organization, product or activity.
Sharing generic words (registration, deadline, budget, age) is NOT enough: rules for one event or organization do not apply to a different one.`;

const KB_TOP_K = 3;
// Gate 1: a source whose best chunk is less similar than this to every fact is not about this document.
// Measured with `npm run eval`: festival notes 0.78, an unrelated French email sharing words like
// "inscription" 0.73. Similarity alone cannot separate same-language documents, so this only drops
// clearly unrelated ones cheaply; the LLM gate (gate 2) makes the real decision.
const KB_MIN_SIMILARITY = 0.6;

// Expected fields per document type; the LLM proposes a checklist only for "other".
export const CHECKLISTS: Record<Exclude<DocType, "other">, string[]> = {
  meeting_report: [
    "meeting date",
    "attendees",
    "decisions",
    "action items with an owner",
    "deadline for each action item",
    "next meeting date and place",
    "date of each event or project being planned",
  ],
  form: [
    "form title and purpose",
    "fields to fill in",
    "instructions for filling it in",
    "submission deadline",
    "where or to whom to submit it",
    "contact for questions",
  ],
  article: ["title", "author", "publication date", "main message", "sources or references", "conclusion"],
  report: [
    "title",
    "author or owner",
    "date or period covered",
    "purpose and scope",
    "key findings",
    "conclusions or recommendations",
    "data sources",
  ],
  letter: ["sender", "recipient", "date", "subject", "main request or message", "expected action or reply", "signature"],
  product_sheet: [
    "product name",
    "description",
    "key specifications",
    "price",
    "availability",
    "dimensions or capacity",
    "safety or usage notes",
    "manufacturer or contact",
  ],
  procedure: [
    "purpose",
    "scope",
    "prerequisites",
    "ordered steps",
    "roles and responsibilities",
    "expected result",
    "what to do when something goes wrong",
    "version or last update date",
  ],
  email: ["subject", "greeting", "clear request or purpose", "signature or sender name"],
};

// Fields the missing-info check must not ask for: an email's recipient and send date live in its headers.
const NOT_EXPECTED: Partial<Record<DocType, string[]>> = { email: ["recipient", "send date"] };
// Short correspondence: a missing detail is a minor problem, never a high-severity one.
const LOW_SEVERITY_MISSING = new Set<DocType>(["letter", "email"]);

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

// Step 2: same single-valued entity+attribute with different values in different blocks = contradiction.
// Pure code, no LLM. Multi-valued attributes (tools, skills, attendees…) are lists, never contradictions,
// and values listed together in one block are never a contradiction either.
export function findContradictions(facts: Fact[]): Issue[] {
  const groups = Map.groupBy(facts, (f) => `${norm(f.entity)}|${norm(f.attribute)}`);
  return [...groups.values()]
    .filter((g) => g.every((f) => f.singleValued)) // one "multi" vote and it is treated as a list
    .filter((g) => g.some((a) => g.some((b) => a.blockId !== b.blockId && norm(a.value) !== norm(b.value))))
    .map((g) => ({
      kind: "contradiction",
      severity: "high",
      description: `${g[0].entity} — ${g[0].attribute}: ${[...new Set(g.map((f) => f.value))].join(" ≠ ")}`,
      blockIds: [...new Set(g.map((f) => f.blockId))],
      evidence: g.map((f) => `[${f.blockId}] ${f.value}`),
      kbSources: [],
    }));
}

async function extractFacts(blocks: Block[], onModel: OnModel): Promise<Fact[]> {
  const output = await generateStructured(MODELS.consistency, "facts", onModel, {
    system: FACTS_SYSTEM,
    prompt: formatBlocks(blocks),
    schema: factsSchema,
  });
  const ids = new Set(blocks.map((b) => b.id));
  return output.facts.filter((f) => ids.has(f.blockId));
}

async function findMissing(blocks: Block[], analysis: Analysis, outputLanguage: string, onModel: OnModel): Promise<Issue[]> {
  const checklist =
    analysis.docType === "other"
      ? (
          await generateStructured(MODELS.consistency, "checklist", onModel, {
            system: CHECKLIST_SYSTEM,
            prompt: `Document topics: ${analysis.topics.join(", ")}\nSections: ${analysis.sections.map((s) => s.title).join(", ")}`,
            schema: checklistSchema,
          })
        ).fields
      : CHECKLISTS[analysis.docType];

  const notExpected = NOT_EXPECTED[analysis.docType];
  const output = await generateStructured(MODELS.consistency, "missing", onModel, {
    system: MISSING_SYSTEM,
    prompt:
      `Output language: ${outputLanguage}\nExpected fields: ${checklist.join("; ")}\n` +
      (notExpected ? `Never report these, they are not part of this kind of document: ${notExpected.join("; ")}\n` : "") +
      `\n${formatBlocks(blocks)}`,
    schema: missingSchema,
  });
  const ids = new Set(blocks.map((b) => b.id));
  return output.missing.map((m) => ({
    kind: "missing",
    severity: LOW_SEVERITY_MISSING.has(analysis.docType) ? "low" : m.severity,
    description: m.description,
    blockIds: m.blockIds.filter((id) => ids.has(id)),
    evidence: [],
    kbSources: [],
  }));
}

type KbFinding = z.infer<typeof kbJudgeSchema>["findings"][number];

/**
 * Turns the judge's findings into issues. Keeps only what is grounded: a real fact index and kb ids that
 * were actually retrieved for that fact (at least one, so every issue has a citation). Drops duplicates.
 */
export function toKbIssues(findings: KbFinding[], facts: Fact[], hits: Hit[][]): Issue[] {
  const seen = new Set<string>();
  return findings.flatMap((f) => {
    const fact = facts[f.factIndex];
    const retrieved = hits[f.factIndex] ?? [];
    const sources = [...new Set(f.kbIds.map((id) => id.replace(/^kb:/, "")))].filter((id) =>
      retrieved.some((h) => h.id === id),
    );
    const key = `${f.kind}|${fact?.blockId}|${sources.join(",")}`;
    if (!fact || !sources.length || seen.has(key)) return [];
    seen.add(key);
    return [
      {
        kind: f.kind,
        severity: f.severity,
        description: f.description,
        blockIds: [fact.blockId],
        evidence: [
          `[${fact.blockId}] ${fact.value}`,
          ...sources.map((id) => `[kb:${id}] ${retrieved.find((h) => h.id === id)!.text.split("\n\n").slice(1).join(" ")}`),
        ],
        kbSources: sources,
      },
    ];
  });
}

/** Gate 1: the best similarity per reference source, and the sources at or above the threshold. */
export function sourcesAboveThreshold(hits: Hit[][], min: number) {
  const best = new Map<string, number>();
  for (const h of hits.flat()) best.set(h.source, Math.max(best.get(h.source) ?? -1, h.score));
  return { best, candidates: [...best].filter(([, score]) => score >= min).map(([source]) => source) };
}

// Gate 2: one LLM yes/no per candidate source, from the document's subject and each source's opening.
async function applicableSources(
  candidates: string[],
  kb: EmbeddedChunk[],
  blocks: Block[],
  analysis: Analysis,
  onModel: OnModel,
): Promise<Set<string>> {
  const sources = candidates.map((source) => {
    const chunks = kb.filter((c) => c.source === source);
    return `### ${source}\nSections: ${chunks.map((c) => c.text.split("\n\n")[0]).join(" | ")}\nStart: ${chunks[0].text.slice(0, 600)}`;
  });
  const output = await generateStructured(MODELS.consistency, "kb-gate", onModel, {
    system: KB_GATE_SYSTEM,
    prompt:
      `Document type: ${analysis.docType}\nTopics: ${analysis.topics.join(", ")}\nDocument start:\n` +
      formatBlocks(blocks).slice(0, 1500) +
      `\n\nReference sources:\n${sources.join("\n\n")}`,
    schema: kbGateSchema,
  });
  return new Set(output.sources.filter((s) => s.applies && candidates.includes(s.source)).map((s) => s.source));
}

// Step 4 (RAG): retrieve the top-3 reference chunks per fact; if the knowledge base applies to this
// document (similarity gate + LLM gate), one LLM call judges all facts at once against the applicable sources.
async function checkAgainstKb(
  facts: Fact[],
  kb: EmbeddedChunk[],
  blocks: Block[],
  analysis: Analysis,
  outputLanguage: string,
  onModel: OnModel,
  note: (message: string) => void,
): Promise<Issue[]> {
  if (!facts.length || !kb.length) return [];
  const queries = await embedQueries(facts.map((f) => `${f.entity} — ${f.attribute}: ${f.value}`));
  const allHits = queries.map((q) => search(kb, q, KB_TOP_K));

  const { best, candidates } = sourcesAboveThreshold(allHits, KB_MIN_SIMILARITY);
  const scores = [...best].map(([s, v]) => `${s} ${v.toFixed(2)}`).join(", ");
  const applicable = candidates.length ? await applicableSources(candidates, kb, blocks, analysis, onModel) : new Set();
  if (!applicable.size) {
    note(`Knowledge base not applicable to this document (best similarity: ${scores}; threshold ${KB_MIN_SIMILARITY})`);
    return [];
  }
  note(`Knowledge base applies: ${[...applicable].join(", ")} (best similarity: ${scores})`);
  // Only chunks from sources that passed both gates can be shown to the judge or cited.
  const hits = allHits.map((hs) => hs.filter((h) => applicable.has(h.source)));

  const excerpts = new Map(hits.flat().map((h) => [h.id, h.text]));
  const prompt =
    `Output language: ${outputLanguage}\n\nReference excerpts:\n` +
    [...excerpts].map(([id, text]) => `[kb:${id}]\n${text}`).join("\n\n") +
    `\n\nFacts:\n` +
    facts
      .map((f, i) => ({ f, i }))
      .filter(({ i }) => hits[i].length)
      .map(({ f, i }) => `${i}. [${f.blockId}] ${f.entity} — ${f.attribute}: ${f.value} (excerpts: ${hits[i].map((h) => `kb:${h.id}`).join(", ")})`)
      .join("\n");
  const output = await generateStructured(MODELS.consistency, "kb-judge", onModel, { system: KB_SYSTEM, prompt, schema: kbJudgeSchema });
  return toKbIssues(output.findings, facts, hits);
}

export async function consistency(
  blocks: Block[],
  analysis: Analysis,
  outputLanguage: string,
  onModel: OnModel,
  note: (message: string) => void,
  extraKbDocs: { name: string; text: string }[] = [],
): Promise<Issue[]> {
  const [facts, missing, kb] = await Promise.all([
    extractFacts(blocks, onModel),
    findMissing(blocks, analysis, outputLanguage, onModel),
    knowledgeBaseWith(extraKbDocs),
  ]);
  const kbIssues = await checkAgainstKb(facts, kb, blocks, analysis, outputLanguage, onModel, note);
  return [...findContradictions(facts), ...missing, ...kbIssues];
}
