import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { embedMany } from "ai";
import { EMBEDDING_DIMENSIONS, MODELS } from "../models.ts";

type TaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

// The free Gemini tier allows ~1 000 embedded texts per day, and every eval run re-embeds the same
// fixtures: embeddings are cached by text hash, in memory always, and on disk outside production
// (dev server, scripts, eval). Vercel's filesystem is read-only, so production uses memory only.
// shortcut: the memory cache grows without bound per server instance; cap it if documents get large or many.
const DISK_DIR = process.env.NODE_ENV === "production" ? null : path.join(".cache", "embeddings");
const memory = new Map<string, number[]>();

/** Counters since start (or the last reset): texts sent to the API, API calls, texts served from cache. */
export const embeddingStats = { texts: 0, calls: 0, cacheHits: 0 };
export const resetEmbeddingStats = () => Object.assign(embeddingStats, { texts: 0, calls: 0, cacheHits: 0 });
export const formatEmbeddingStats = () =>
  `embeddings: ${embeddingStats.texts} texts sent in ${embeddingStats.calls} calls, ${embeddingStats.cacheHits} from cache`;

const keyOf = (text: string, taskType: TaskType) =>
  createHash("sha256").update(`${MODELS.embeddings.modelId}|${EMBEDDING_DIMENSIONS}|${taskType}|${text}`).digest("hex");

/** Embeds only the texts missing from the cache, in one batched call, and stores the results. */
export async function embedWithCache(
  values: string[],
  taskType: TaskType,
  embed: (texts: string[]) => Promise<number[][]>,
  diskDir: string | null = DISK_DIR,
): Promise<number[][]> {
  const keys = values.map((v) => keyOf(v, taskType));
  const results = await Promise.all(
    keys.map(async (key) => {
      if (memory.has(key)) return memory.get(key)!;
      if (!diskDir) return undefined;
      const cached = await readFile(path.join(diskDir, `${key}.json`), "utf8").catch(() => null);
      if (cached) memory.set(key, JSON.parse(cached));
      return memory.get(key);
    }),
  );
  const missing = [...new Set(keys.filter((_, i) => !results[i]))];
  embeddingStats.cacheHits += values.length - keys.filter((_, i) => !results[i]).length;
  if (missing.length) {
    const texts = missing.map((k) => values[keys.indexOf(k)]);
    const embeddings = await embed(texts);
    embeddingStats.texts += texts.length;
    embeddingStats.calls += 1;
    if (diskDir) await mkdir(diskDir, { recursive: true });
    await Promise.all(
      missing.map(async (key, i) => {
        memory.set(key, embeddings[i]);
        if (diskDir) await writeFile(path.join(diskDir, `${key}.json`), JSON.stringify(embeddings[i]));
      }),
    );
  }
  return keys.map((k) => memory.get(k)!);
}

// Gemini embeds documents and queries differently; using the matching task type improves retrieval.
function embedTexts(values: string[], taskType: TaskType) {
  if (!values.length) return Promise.resolve([]);
  return embedWithCache(values, taskType, async (texts) => {
    const { embeddings } = await embedMany({
      model: MODELS.embeddings,
      values: texts,
      providerOptions: { google: { taskType, outputDimensionality: EMBEDDING_DIMENSIONS } },
    });
    return embeddings;
  });
}

export const embedDocuments = (texts: string[]) => embedTexts(texts, "RETRIEVAL_DOCUMENT");
export const embedQueries = (texts: string[]) => embedTexts(texts, "RETRIEVAL_QUERY");
