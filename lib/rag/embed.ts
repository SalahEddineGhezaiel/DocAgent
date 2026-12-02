import { embedMany } from "ai";
import { EMBEDDING_DIMENSIONS, MODELS } from "../models.ts";

// Gemini embeds documents and queries differently; using the matching task type improves retrieval.
async function embedTexts(values: string[], taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY") {
  if (!values.length) return [];
  const { embeddings } = await embedMany({
    model: MODELS.embeddings,
    values,
    providerOptions: { google: { taskType, outputDimensionality: EMBEDDING_DIMENSIONS } },
  });
  return embeddings;
}

export const embedDocuments = (texts: string[]) => embedTexts(texts, "RETRIEVAL_DOCUMENT");
export const embedQueries = (texts: string[]) => embedTexts(texts, "RETRIEVAL_QUERY");
