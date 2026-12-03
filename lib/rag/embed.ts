import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { EMBEDDING_MODEL } from "../models.ts";

type TaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

// Embeddings run locally with transformers.js: no API key and no quota. The model (~120 MB) is downloaded
// once into a cache folder; Vercel's filesystem is read-only except /tmp.
env.cacheDir = process.env.NODE_ENV === "production" ? "/tmp/transformers-cache" : path.join(".cache", "transformers");

// Results are also cached by text hash, in memory always and on disk outside production (dev, scripts,
// eval), so re-runs do not recompute them.
// shortcut: the memory cache grows without bound per server instance; cap it if documents get large or many.
const DISK_DIR = process.env.NODE_ENV === "production" ? null : path.join(".cache", "embeddings");
const memory = new Map<string, number[]>();

/** Counters since start (or the last reset): texts embedded, batches, texts served from cache. */
export const embeddingStats = { texts: 0, calls: 0, cacheHits: 0 };
export const resetEmbeddingStats = () => Object.assign(embeddingStats, { texts: 0, calls: 0, cacheHits: 0 });
export const formatEmbeddingStats = () =>
  `embeddings: ${embeddingStats.texts} texts embedded in ${embeddingStats.calls} batches, ${embeddingStats.cacheHits} from cache`;

const keyOf = (text: string, taskType: TaskType) =>
  createHash("sha256").update(`${EMBEDDING_MODEL}|${taskType}|${text}`).digest("hex");

/** Embeds only the texts missing from the cache, in one batch, and stores the results. */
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

// One model instance per process, loaded on first use (a few seconds; the first download takes longer).
let extractor: Promise<FeatureExtractionPipeline> | null = null;
const loadExtractor = () => {
  extractor ??= pipeline("feature-extraction", EMBEDDING_MODEL, { dtype: "q8" });
  extractor.catch(() => (extractor = null)); // a failed load is retried next time
  return extractor;
};

// e5 models expect "query: " and "passage: " prefixes: questions and documents are embedded differently.
function embedTexts(values: string[], taskType: TaskType) {
  if (!values.length) return Promise.resolve([]);
  return embedWithCache(values, taskType, async (texts) => {
    const prefix = taskType === "RETRIEVAL_QUERY" ? "query: " : "passage: ";
    const output = await (await loadExtractor())(texts.map((t) => prefix + t), { pooling: "mean", normalize: true });
    return output.tolist() as number[][];
  });
}

export const embedDocuments = (texts: string[]) => embedTexts(texts, "RETRIEVAL_DOCUMENT");
export const embedQueries = (texts: string[]) => embedTexts(texts, "RETRIEVAL_QUERY");
