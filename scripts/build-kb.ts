// Chunks + embeds every .md file in knowledge/ into data/kb-index.json. Usage: npm run build-kb
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chunkMarkdown } from "../lib/rag/chunk.ts";
import { embedDocuments, formatEmbeddingStats } from "../lib/rag/embed.ts";
import { EMBEDDING_MODEL } from "../lib/models.ts";

const files = (await readdir("knowledge")).filter((f) => f.endsWith(".md")).sort();
if (!files.length) throw new Error("No .md files in knowledge/");

const chunks = [];
for (const file of files) {
  const fileChunks = chunkMarkdown(await readFile(path.join("knowledge", file), "utf8"), path.basename(file, ".md"));
  console.log(`${file}: ${fileChunks.length} chunks`);
  chunks.push(...fileChunks);
}

const embeddings = await embedDocuments(chunks.map((c) => c.text));
const index = chunks.map((c, i) => ({ ...c, model: EMBEDDING_MODEL, embedding: embeddings[i] }));

await mkdir("data", { recursive: true });
await writeFile("data/kb-index.json", JSON.stringify(index) + "\n");
console.log(`Wrote data/kb-index.json: ${index.length} chunks, ${embeddings[0].length} dimensions`);
console.log(formatEmbeddingStats());
