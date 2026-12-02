import { cosineSimilarity } from "ai";
import kbIndex from "../../data/kb-index.json" with { type: "json" };
import { chunkMarkdown, type EmbeddedChunk } from "./chunk.ts";
import { embedDocuments } from "./embed.ts";

/** The prebuilt knowledge base (`npm run build-kb`), bundled with the app. */
export const KB_INDEX: EmbeddedChunk[] = kbIndex;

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

/** The prebuilt index plus extra reference documents sent with the request, embedded on the fly. */
export async function knowledgeBaseWith(extraDocs: { name: string; text: string }[] = []): Promise<EmbeddedChunk[]> {
  const chunks = extraDocs.flatMap((d) => chunkMarkdown(d.text, d.name));
  const embeddings = await embedDocuments(chunks.map((c) => c.text));
  return [...KB_INDEX, ...chunks.map((c, i) => ({ ...c, embedding: embeddings[i] }))];
}
