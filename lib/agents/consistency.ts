import type { z } from "zod";
import { MODELS, generateStructured, type OnModel } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { embedQueries } from "../rag/embed.ts";
import { hasVectors, knowledgeBaseTexts, knowledgeBaseWith, search, type Hit } from "../rag/store.ts";
import { gateKnowledgeBase } from "../rag/gate.ts";
import { keywordSearch } from "../rag/bm25.ts";
import type { EmbeddedChunk } from "../rag/chunk.ts";
import {
  canonicalNamesSchema,
  checklistSchema,
  factsSchema,
  kbJudgeSchema,
  missingSchema,
  type Analysis,
  type Block,
  type CanonicalPair,
  type DocType,
  type Fact,
  type Issue,
  type MissingCheck,
} from "../schemas.ts";

const FACTS_SYSTEM = `You extract facts from a document split into blocks, each prefixed with its id like [b1].
Extract every checkable claim: amounts, quantities, dates, deadlines, durations, places, people and their roles, decisions.
For each fact return:
- entity: the specific thing described, a short lowercase name in the document's language (e.g. "project alpha", "main hall", "job offer"). Never a generic category ("task", "decision", "action", "item") shared by different things: two different tasks are two different entities
- attribute: the property, a short lowercase name in the document's language (e.g. "budget", "date", "number of participants")
- value: the value as written in the text
- normalizedValue: the same value in a canonical form, so equal values written differently compare equal: dates as YYYY-MM-DD (YYYY-MM or YYYY if partial), amounts as a plain number and ISO currency code ("1 250 €" and "1250 euros" → "1250 EUR"), counts as a plain number ("60"), durations as a number and English unit ("6 months"), anything else in lowercase as written
- blockId: the block it comes from
- singleValued: true if the attribute can only have one value at a time (age, date, deadline, amount, price, count, duration, place); false if it naturally has several values (skills, tools, languages, attendees, topics, tasks, items of a list). For a multi-valued attribute, return one fact per value.
IMPORTANT: whenever two facts describe the same property of the same thing (even in different sections, even if the values differ), use exactly the same entity and attribute strings, so they can be compared.
When a value is tied to a specific period (a year, a quarter, a season), put the period in the attribute (e.g. "number of members in 2025").`;

const CANONICAL_SYSTEM = `You normalize the names of facts extracted from one document so they can be compared.
You receive numbered (entity | attribute) pairs. Give each pair a canonical entity and a canonical attribute, short and lowercase, in the document's language.
Pairs that name the same property of the same thing must get exactly the same canonical names, even if worded differently (e.g. "members" and "number of members" of the same organization).
Never merge different things: different people, projects, sites, products, or different periods (a 2025 figure and a 2026 figure stay separate). When unsure, keep the pairs separate.`;

const CHECKLIST_SYSTEM = `From a document's topics and section titles, infer what kind of document it is and list the fields a complete document of that kind is expected to contain (6 to 10 short field names, in English).`;

const MISSING_SYSTEM = `You check a document against a checklist of expected fields. You receive the checklist and the document split into blocks, each prefixed with its id like [b1]; "##" marks a section heading (its content is in the blocks that follow) and "-" a list item.
Search the whole document for EVERY checklist field and return one entry per field, in checklist order:
- status "present": the document gives it, whatever the form or wording (a name at the end is a signature, a date in any format is a date, items listed under a heading count);
- status "vague": it is mentioned but too imprecise to act on (e.g. "in two weeks" with no date or place). A year or month alone is a vague date when a specific day is needed (e.g. an event or meeting dated only "2026");
- status "absent": the document does not give it at all.
For present and vague, give the blockId and the exact quote from that block. For absent, give the block where it would belong (or "") and an empty quote.
Judge only whether information is there, never how a present field is written (e.g. a name without a first name). Values that are present but contradict each other are "present": another check handles contradictions.
For vague and absent, write a one-sentence description in the output language and a severity; for present, leave the description empty.`;

const KB_SYSTEM = `You check facts from a document against reference documents (rules, policies, the knowledge base).
You receive reference excerpts labeled [kb:id], then numbered facts, each with the ids of the excerpts retrieved for it.
Report a finding only when an excerpt clearly applies to the fact and:
- kind "kb_conflict": the fact violates or contradicts it (e.g. a deadline later than the rule allows, a count above a maximum);
- kind "missing": it requires something about the fact that the document does not state (e.g. a required property of a venue).
A value within an allowed limit is NOT a conflict. Ignore excerpts that do not apply to the fact. Report each problem once.
For each finding return: factIndex, kind, severity, description (state the document's value and what the reference says, in plain words for the reader: never mention fact numbers, indexes or excerpt ids), kbIds (the supporting excerpt ids, without "kb:").
Write the descriptions in the output language.`;

const KB_TOP_K = 3;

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
  exhibit_card: ["title", "date (year)", "inventor or team (named)", "room", "description", "impact", "real or future (imagined)"],
};

// Only checklist fields can be reported missing, so the email checklist leaves out recipient and send date
// (they live in the headers). Short correspondence: a missing detail is a minor problem, never a high-severity one.
const LOW_SEVERITY_MISSING = new Set<DocType>(["letter", "email"]);

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

// Step 2: same single-valued entity+attribute with different values in different blocks = contradiction.
// Pure code, no LLM. Multi-valued attributes (tools, skills, attendees…) are lists, never contradictions,
// and values listed together in one block are never a contradiction either.
export function contradictionGroups(facts: Fact[]): Fact[][] {
  const groups = Map.groupBy(facts, (f) => `${norm(f.entity)}|${norm(f.attribute)}`);
  return [...groups.values()]
    .filter((g) => g.every((f) => f.singleValued)) // one "multi" vote and it is treated as a list
    .filter((g) => g.some((a) => g.some((b) => a.blockId !== b.blockId && norm(a.normalizedValue) !== norm(b.normalizedValue))));
}

/** The distinct (entity, attribute) pairs, in first-seen order, as the canonicalization pass sees them. */
export const namePairs = (facts: Fact[]) => [...new Map(facts.map((f) => [`${f.entity}|${f.attribute}`, f])).values()];

/** Renames facts to the canonical names; pairs the model skipped or garbled keep their own names. */
export function applyCanonicalNames(facts: Fact[], canonical: CanonicalPair[]): Fact[] {
  const pairs = namePairs(facts);
  const rename = new Map(
    canonical
      .filter((c) => pairs[c.index] && c.entity.trim() && c.attribute.trim())
      .map((c) => [`${pairs[c.index].entity}|${pairs[c.index].attribute}`, c]),
  );
  return facts.map((f) => {
    const c = rename.get(`${f.entity}|${f.attribute}`);
    return c ? { ...f, entity: c.entity, attribute: c.attribute } : f;
  });
}

// One LLM pass so "members" and "number of members" of the same thing land in one contradiction group.
async function canonicalizeNames(facts: Fact[], onModel: OnModel, note: (m: string) => void): Promise<Fact[]> {
  const pairs = namePairs(facts);
  if (pairs.length < 2) return facts;
  try {
    const output = await generateStructured(MODELS.consistency, "names", onModel, {
      system: CANONICAL_SYSTEM,
      prompt: pairs.map((p, i) => `${i}. ${p.entity} | ${p.attribute}`).join("\n"),
      schema: canonicalNamesSchema, maxOutputTokens: 2000,
    emptyIf: (o) => !o.pairs.length && "no names mapped",
    });
    return applyCanonicalNames(facts, output.pairs);
  } catch {
    // Not fatal: contradictions still work on the extractor's own names, just with fewer matches.
    note("Attribute-name normalization failed; contradiction check used the raw names");
    return facts;
  }
}

export function findContradictions(facts: Fact[]): Issue[] {
  return contradictionGroups(facts).map((g) => ({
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
    schema: factsSchema, maxOutputTokens: 4000,
  });
  const ids = new Set(blocks.map((b) => b.id));
  return output.facts.filter((f) => ids.has(f.blockId));
}

type MissingItem = { issue: Issue; entity: string; attribute: string };

// Loose name match: "durée" ~ "durée du stage", spaces and case ignored.
const sameName = (a: string, b: string) => {
  const [x, y] = [norm(a), norm(b)];
  return Boolean(x && y && (x.includes(y) || y.includes(x)));
};

/**
 * A "missing" finding about something that is actually present twice with different values is a
 * restatement of the contradiction: drop it when it names the same entity and attribute, or when it
 * points at every block of the contradiction.
 */
export function dropMissingCoveredByContradictions(missing: MissingItem[], groups: Fact[][]): MissingItem[] {
  return missing.filter(
    (m) =>
      !groups.some((g) => {
        const blocks = new Set(g.map((f) => f.blockId));
        const coversBlocks = blocks.size >= 2 && [...blocks].every((b) => m.issue.blockIds.includes(b));
        return coversBlocks || (sameName(m.entity, g[0].entity) && sameName(m.attribute, g[0].attribute));
      }),
  );
}

async function findMissing(blocks: Block[], analysis: Analysis, outputLanguage: string, onModel: OnModel): Promise<MissingItem[]> {
  const checklist =
    analysis.docType === "other"
      ? (
          await generateStructured(MODELS.consistency, "checklist", onModel, {
            system: CHECKLIST_SYSTEM,
            prompt: `Document topics: ${analysis.topics.join(", ")}\nSections: ${analysis.sections.map((s) => s.title).join(", ")}`,
            schema: checklistSchema, maxOutputTokens: 600,
          })
        ).fields
      : CHECKLISTS[analysis.docType];

  const output = await generateStructured(MODELS.consistency, "missing", onModel, {
    system: MISSING_SYSTEM,
    prompt:
      `Output language: ${outputLanguage}\nChecklist:\n${checklist.map((f) => `- ${f}`).join("\n")}\n\n` +
      formatBlocks(blocks),
    schema: missingSchema, maxOutputTokens: 2500,
    emptyIf: (o) => !o.fields.length && "no checklist field checked",
  });
  return toMissingItems(output.fields, checklist, blocks, LOW_SEVERITY_MISSING.has(analysis.docType));
}

/**
 * Keeps the checklist fields the model found vague or absent. Guards: a field outside the checklist is
 * dropped (no speculative extras), and a "vague" claim must quote text that really is in its block.
 */
export function toMissingItems(checks: MissingCheck[], checklist: string[], blocks: Block[], lowSeverity: boolean): MissingItem[] {
  const wanted = new Set(checklist.map(norm));
  const text = new Map(blocks.map((b) => [b.id, b.text]));
  return checks
    .filter((c) => wanted.has(norm(c.field)) && c.status !== "present")
    .filter((c) => c.status === "absent" || (c.quote && text.get(c.blockId)?.includes(c.quote)))
    .map((c) => ({
      entity: c.entity,
      attribute: c.attribute,
      issue: {
        kind: "missing",
        severity: lowSeverity ? "low" : c.severity,
        description: c.description,
        blockIds: text.has(c.blockId) ? [c.blockId] : [],
        evidence: c.status === "vague" ? [`[${c.blockId}] ${c.quote}`] : [],
        kbSources: [],
      },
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
  const factTexts = facts.map((f) => `${f.entity} — ${f.attribute}: ${f.value}`);
  // Embeddings unavailable (model cannot load): keyword search (BM25) per fact, and the gate skips its
  // similarity step (the LLM decides alone), so rule conflicts are still found.
  // Without vectors on every chunk (keyword mode, failed embedding), cosine search is impossible: BM25.
  const vectors = !hasVectors(kb) ? null : await embedQueries(factTexts).catch((e) => {
    console.warn("KB check: embeddings unavailable, keyword search used:", e instanceof Error ? e.message : e);
    return null;
  });
  if (!vectors) note("Knowledge-base check used keyword search (embeddings unavailable).");
  const allHits = vectors
    ? vectors.map((q) => search(kb, q, KB_TOP_K))
    : factTexts.map((t) => keywordSearch(kb, t, KB_TOP_K));

  const about = `Document type: ${analysis.docType}\nTopics: ${analysis.topics.join(", ")}`;
  const gate = await gateKnowledgeBase(kb, vectors ? allHits : null, blocks, about, MODELS.consistency, onModel);
  note(gate.note);
  if (!gate.applicable.size) return [];
  const applicable = gate.applicable;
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
  const output = await generateStructured(MODELS.consistency, "kb-judge", onModel, { system: KB_SYSTEM, prompt, schema: kbJudgeSchema, maxOutputTokens: 2000 });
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
  // A calm note for the trace; the raw provider error (quota, billing…) goes to the server log.
  const kbSkipped = (e: unknown) => {
    console.warn("Knowledge-base check skipped:", e instanceof Error ? e.message : e);
    note("Knowledge-base check skipped: the embedding service is unavailable right now.");
  };
  const [facts, missing, kb] = await Promise.all([
    extractFacts(blocks, onModel),
    findMissing(blocks, analysis, outputLanguage, onModel),
    // Embeddings unavailable: the same chunks as text only, searched by keywords in checkAgainstKb.
    knowledgeBaseWith(extraKbDocs).catch((e) => {
      console.warn("KB: embeddings unavailable, text-only chunks used:", e instanceof Error ? e.message : e);
      return knowledgeBaseTexts(extraKbDocs);
    }),
  ]);
  const [named, kbIssues] = await Promise.all([
    canonicalizeNames(facts, onModel, note),
    // A failed knowledge-base check (e.g. embedding quota) must not take down the contradiction and
    // missing-info results: it is reported in the trace instead.
    checkAgainstKb(facts, kb, blocks, analysis, outputLanguage, onModel, note).catch((e) => {
      kbSkipped(e);
      return [];
    }),
  ]);
  const kept = dropMissingCoveredByContradictions(missing, contradictionGroups(named)).map((m) => m.issue);
  return [...findContradictions(named), ...kept, ...kbIssues];
}
