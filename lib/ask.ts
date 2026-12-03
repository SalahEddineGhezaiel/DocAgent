import { createHash } from "node:crypto";
import { MODELS, generateStructured, type ModelUse, type OnModel } from "./models.ts";
import { ingest } from "./ingest.ts";
import { embedDocuments, embedQueries } from "./rag/embed.ts";
import { KB_INDEX, knowledgeBaseWith, search, type Hit } from "./rag/store.ts";
import { gateKnowledgeBase } from "./rag/gate.ts";
import { keywordSearch } from "./rag/bm25.ts";
import { chunkMarkdown, type EmbeddedChunk } from "./rag/chunk.ts";
import { askAnswerSchema, type AskAnswer, type AskRequest, type Block } from "./schemas.ts";

const ASK_SYSTEM = `You answer a question about a document using ONLY the excerpts you are given: document blocks labeled [b1], [b2]… and reference excerpts labeled [kb:…] (rules or policies that apply to the document).
- Use only what the excerpts state. Never use outside knowledge, never guess, never fill gaps.
- If the excerpts do not contain the answer, set found to false and return no sentences.
- Otherwise answer in 1 to 4 short sentences. Each sentence lists the ids of the excerpts that support it ("b4", "kb:policy#1") in its citations; do not write ids or the word "excerpt" in the sentence text (say "the document" or "the rules").
- If the document gives two different values, or the document and a reference excerpt disagree, say so and cite both.
- Answer in the language of the question.`;

const TOP_BLOCKS = 5;
const TOP_KB = 3;
// Below this, an excerpt is not about the question at all; with nothing above it the answer is
// "not found" without calling the LLM. The LLM still decides when excerpts are only loosely related.
const MIN_SIMILARITY = 0.5;

export type AskSource = { id: string; kind: "block" | "kb"; text: string };
export type AskResult = {
  found: boolean;
  sentences: { text: string; citations: string[] }[];
  sources: AskSource[]; // the cited excerpts, for the UI
  notes: string[];
  models: ModelUse[];
};

type Prepared = {
  blocks: Block[];
  docChunks: EmbeddedChunk[];
  kb: EmbeddedChunk[];
  applicable: Set<string>;
  gateNote: string;
  keyword: boolean; // embeddings unavailable: keyword search (BM25) instead of vectors
};

// The document's embeddings and the KB gate depend only on the document, not on the question: compute
// them once per document and reuse them for follow-up questions.
// shortcut: in-memory, per server instance, at most 20 documents; use a shared cache (KV) if instances multiply.
const prepared = new Map<string, Promise<Prepared>>();

async function prepare(text: string, extraKb: AskRequest["knowledgeBase"], onModel: OnModel): Promise<Prepared> {
  const blocks = ingest(text);
  let docChunks: EmbeddedChunk[], kb: EmbeddedChunk[], keyword = false;
  try {
    const [embeddings, withExtra] = await Promise.all([embedDocuments(blocks.map((b) => b.text)), knowledgeBaseWith(extraKb)]);
    docChunks = blocks.map((b, i) => ({ id: b.id, source: "document", text: b.text, embedding: embeddings[i] }));
    kb = withExtra;
  } catch {
    // Embeddings unavailable (e.g. daily quota): same texts, searched by keywords instead.
    keyword = true;
    docChunks = blocks.map((b) => ({ id: b.id, source: "document", text: b.text, embedding: [] }));
    kb = [...KB_INDEX, ...(extraKb ?? []).flatMap((d) => chunkMarkdown(d.text, d.name).map((c) => ({ ...c, embedding: [] })))];
  }
  if (!kb.length) return { blocks, docChunks, kb, applicable: new Set(), gateNote: "No knowledge base", keyword };
  // Same gate as the Consistency check: each block's best knowledge-base match, then the LLM yes/no
  // (without embeddings, the similarity step is skipped and the LLM decides alone).
  const hits = keyword ? null : docChunks.map((c) => search(kb, c.embedding, 1));
  const gate = await gateKnowledgeBase(kb, hits, blocks, "", MODELS.ask, onModel);
  return { blocks, docChunks, kb, applicable: gate.applicable, gateNote: gate.note, keyword };
}

function getPrepared(text: string, extraKb: AskRequest["knowledgeBase"], onModel: OnModel) {
  const key = createHash("sha256").update(JSON.stringify([text, extraKb ?? []])).digest("hex");
  let entry = prepared.get(key);
  if (!entry) {
    if (prepared.size >= 20) prepared.delete(prepared.keys().next().value!);
    entry = prepare(text, extraKb, onModel);
    // A failed or keyword-only preparation is redone next time, so embeddings are used once they are back.
    entry.then((p) => p.keyword && prepared.delete(key), () => prepared.delete(key));
    prepared.set(key, entry);
  }
  return entry;
}

/**
 * Keeps only sentences backed by an excerpt that was actually given to the model. An answer with no
 * supported sentence becomes "not found": nothing reaches the user without a citation.
 */
export function toAskResult(answer: AskAnswer, context: Hit[]): Pick<AskResult, "found" | "sentences" | "sources"> {
  const byId = new Map(context.map((h) => [h.source === "document" ? h.id : `kb:${h.id}`, h]));
  const sentences = answer.sentences
    .map((s) => ({ text: s.text.trim(), citations: [...new Set(s.citations.map((c) => c.trim()).filter((c) => byId.has(c)))] }))
    .filter((s) => s.text && s.citations.length);
  if (!answer.found || !sentences.length) return { found: false, sentences: [], sources: [] };
  const cited = [...new Set(sentences.flatMap((s) => s.citations))];
  return {
    found: true,
    sentences,
    sources: cited.map((id) => ({ id, kind: id.startsWith("kb:") ? "kb" : "block", text: byId.get(id)!.text })),
  };
}

export async function ask({ question, text, knowledgeBase }: AskRequest): Promise<AskResult> {
  const models: ModelUse[] = [];
  const onModel: OnModel = (u) => models.push(u);
  const prep = await getPrepared(text, knowledgeBase, onModel);
  const notes = [prep.gateNote];

  // Only sources that passed the relevance gate can be retrieved, shown to the model or cited.
  const gatedKb = prep.kb.filter((c) => prep.applicable.has(c.source));
  const query = prep.keyword ? null : await embedQueries([question]).then(([q]) => q, () => null);
  const context = query
    ? [...search(prep.docChunks, query, TOP_BLOCKS), ...search(gatedKb, query, TOP_KB)].filter((h) => h.score >= MIN_SIMILARITY)
    : [...keywordSearch(prep.docChunks, question, TOP_BLOCKS), ...keywordSearch(gatedKb, question, TOP_KB)];
  if (!query) notes.push("Embeddings unavailable: keyword search (BM25) used instead");
  if (!context.length) return { found: false, sentences: [], sources: [], notes: [...notes, "Nothing relevant retrieved"], models };

  const answer = await generateStructured(MODELS.ask, "answer", onModel, {
    system: ASK_SYSTEM,
    prompt:
      `Question: ${question}\n\nExcerpts:\n` +
      context.map((h) => (h.source === "document" ? `[${h.id}] ${h.text}` : `[kb:${h.id}]\n${h.text}`)).join("\n\n"),
    schema: askAnswerSchema, maxOutputTokens: 1000,
  });
  return { ...toAskResult(answer, context), notes, models };
}
