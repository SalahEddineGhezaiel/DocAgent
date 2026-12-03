import { cosineSimilarity } from "ai";
import kbIndex from "../../data/kb-index.json" with { type: "json" };
import { chunkMarkdown, type EmbeddedChunk } from "./chunk.ts";
import { embedDocuments } from "./embed.ts";
import { EMBEDDING_MODEL } from "../models.ts";

/** The prebuilt knowledge base (`npm run build-kb`), bundled with the app. */
export const KB_INDEX: EmbeddedChunk[] = kbIndex;

/** Throws when the index was built with another embedding model: its vectors are not comparable. */
export function assertIndexModel(index: EmbeddedChunk[] = KB_INDEX) {
  if (index.length && index[0].model !== EMBEDDING_MODEL) {
    throw new Error(`data/kb-index.json was built with ${index[0].model ?? "another embedding model"}; run npm run build-kb`);
  }
}

export type Hit = EmbeddedChunk & { score: number };

/** Top-k chunks by cosine similarity, best first. */
export function search(chunks: EmbeddedChunk[], query: number[], k: number): Hit[] {
  if (chunks.length && chunks[0].embedding.length !== query.length) {
    throw new Error(
      `Knowledge base embeddings have ${chunks[0].embedding.length} dimensions, the query has ${query.length}. Run \`npm run build-kb\`.`,
    );
  }
  return chunks
    .map((c) => ({ ...c, score: cosineSimilarity(c.embedding, query) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

/** The prebuilt index plus extra reference documents as text only (no vectors): enough for keyword search. */
export const knowledgeBaseTexts = (extraDocs: { name: string; text: string }[] = []): EmbeddedChunk[] => [
  ...KB_INDEX,
  ...extraDocs.flatMap((d) => chunkMarkdown(d.text, d.name).map((c) => ({ ...c, embedding: [] }))),
];

/** True when every chunk has a vector of the same size: cosine search is possible. */
export const hasVectors = (chunks: EmbeddedChunk[]) =>
  chunks.length > 0 && chunks.every((c) => c.embedding.length > 0 && c.embedding.length === chunks[0].embedding.length);

/** The prebuilt index plus extra reference documents sent with the request, embedded on the fly. */
export async function knowledgeBaseWith(extraDocs: { name: string; text: string }[] = []): Promise<EmbeddedChunk[]> {
  assertIndexModel();
  const chunks = extraDocs.flatMap((d) => chunkMarkdown(d.text, d.name));
  const embeddings = await embedDocuments(chunks.map((c) => c.text));
  return [...KB_INDEX, ...chunks.map((c, i) => ({ ...c, embedding: embeddings[i] }))];
}
