import type { EmbeddedChunk } from "./chunk.ts";
import type { Hit } from "./store.ts";

// Keyword search (BM25) over chunk texts: the fallback when embeddings are unavailable (quota, outage).

const K1 = 1.2;
const B = 0.75;

// Lowercase, accents removed, split on anything that is not a letter or digit; 1-letter tokens dropped.
const tokenize = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1);

/** Top-k chunks by BM25 score, best first; chunks that share no term with the query are left out. */
export function keywordSearch(chunks: EmbeddedChunk[], query: string, k: number): Hit[] {
  const docs = chunks.map((c) => tokenize(c.text));
  const avgLength = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
  const docFreq = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
  const terms = [...new Set(tokenize(query))];
  return chunks
    .map((c, i) => {
      const counts = Map.groupBy(docs[i], (t) => t);
      const score = terms.reduce((sum, t) => {
        const tf = counts.get(t)?.length ?? 0;
        if (!tf) return sum;
        const n = docFreq.get(t)!;
        const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)); // always > 0, even in tiny corpora
        return sum + (idf * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * docs[i].length) / avgLength));
      }, 0);
      return { ...c, score };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
