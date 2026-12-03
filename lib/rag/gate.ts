import type { LanguageModel } from "ai";
import { generateStructured, type OnModel } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import { kbGateSchema, type Block } from "../schemas.ts";
import type { EmbeddedChunk } from "./chunk.ts";
import type { Hit } from "./store.ts";

// Knowledge-base relevance gate, shared by the Consistency check and Ask: reference sources are used
// only for a document they are actually about.

const KB_GATE_SYSTEM = `You decide whether reference documents (rules, policies) apply to a document.
For each reference source, answer applies = true only if it governs or describes the same subject as the document: the same event, organization, product or activity.
Sharing generic words (registration, deadline, budget, age) is NOT enough: rules for one event or organization do not apply to a different one.`;

// Gate 1: a source whose best chunk is less similar than this to the document is not about it.
// Measured with `npm run eval`: festival notes 0.78, an unrelated French email sharing words like
// "inscription" 0.73. Similarity alone cannot separate same-language documents, so this only drops
// clearly unrelated ones cheaply; the LLM check (gate 2) makes the real decision.
export const KB_MIN_SIMILARITY = 0.6;

/** Gate 1: the best similarity per reference source, and the sources at or above the threshold. */
export function sourcesAboveThreshold(hits: Hit[][], min: number) {
  const best = new Map<string, number>();
  for (const h of hits.flat()) best.set(h.source, Math.max(best.get(h.source) ?? -1, h.score));
  return { best, candidates: [...best].filter(([, score]) => score >= min).map(([source]) => source) };
}

/**
 * Both gates. `hits` are knowledge-base search results for pieces of the document (facts or blocks);
 * null when embeddings are unavailable: gate 1 is skipped and every source goes to the LLM check.
 * `about` is extra context on the document (type, topics), may be empty. Returns the applicable
 * sources and a note for the trace.
 */
export async function gateKnowledgeBase(
  kb: EmbeddedChunk[],
  hits: Hit[][] | null,
  blocks: Block[],
  about: string,
  models: LanguageModel[],
  onModel: OnModel,
): Promise<{ applicable: Set<string>; note: string }> {
  const { best, candidates } = hits
    ? sourcesAboveThreshold(hits, KB_MIN_SIMILARITY)
    : { best: new Map<string, number>(), candidates: [...new Set(kb.map((c) => c.source))] };
  const scores = hits ? [...best].map(([s, v]) => `${s} ${v.toFixed(2)}`).join(", ") : "not measured, no embeddings";
  let applicable = new Set<string>();
  if (candidates.length) {
    // Gate 2: one LLM yes/no per candidate source, from the document's start and each source's outline.
    const sources = candidates.map((source) => {
      const chunks = kb.filter((c) => c.source === source);
      return `### ${source}\nSections: ${chunks.map((c) => c.text.split("\n\n")[0]).join(" | ")}\nStart: ${chunks[0].text.slice(0, 600)}`;
    });
    const output = await generateStructured(models, "kb-gate", onModel, {
      system: KB_GATE_SYSTEM,
      prompt: `${about ? `${about}\n` : ""}Document start:\n${formatBlocks(blocks).slice(0, 1500)}\n\nReference sources:\n${sources.join("\n\n")}`,
      schema: kbGateSchema, maxOutputTokens: 800,
    emptyIf: (o) => !o.sources.length && "no source judged",
    });
    applicable = new Set(output.sources.filter((s) => s.applies && candidates.includes(s.source)).map((s) => s.source));
  }
  return {
    applicable,
    note: applicable.size
      ? `Knowledge base applies: ${[...applicable].join(", ")} (best similarity: ${scores})`
      : `Knowledge base not applicable to this document (best similarity: ${scores}; threshold ${KB_MIN_SIMILARITY})`,
  };
}
