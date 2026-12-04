import { z } from "zod";

export type Block = { id: string; type: "heading" | "paragraph" | "list_item"; text: string };

const severity = z.enum(["low", "medium", "high"]);

// POST /api/analyze body. Limits keep one request within free-tier token budgets.
export const analyzeRequestSchema = z.object({
  text: z.string().trim().min(1).max(200_000),
  /** Language for explanations (reasons, issues, summary), e.g. "en". Default: the document's language. */
  language: z.string().trim().min(2).max(40).optional(),
  /** Structured-data keys to extract. Empty or missing: chosen automatically from the detected doc type. */
  fields: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  /** Extra reference documents for the knowledge-base check. */
  knowledgeBase: z
    .array(z.object({ name: z.string().trim().min(1).max(200), text: z.string().max(200_000) }))
    .max(20)
    .optional(),
});
export type AnalyzeRequest = z.infer<typeof analyzeRequestSchema>;

// POST /api/ask body: the same document text as /api/analyze (block ids match), plus the question.
export const askRequestSchema = analyzeRequestSchema
  .pick({ text: true, knowledgeBase: true })
  .extend({ question: z.string().trim().min(1).max(2_000) });
export type AskRequest = z.infer<typeof askRequestSchema>;

export const NOT_FOUND = "Not found in the document or knowledge base.";

export const askAnswerSchema = z.object({
  found: z.boolean().describe("false when the excerpts do not contain the answer"),
  sentences: z.array(
    z.object({
      text: z.string(),
      citations: z.array(z.string()).describe('ids of the supporting excerpts, e.g. "b4" or "kb:policy#2"'),
    }),
  ),
});
export type AskAnswer = z.infer<typeof askAnswerSchema>;
export type AnalyzeOptions = Omit<AnalyzeRequest, "text">;

export const DOC_TYPES = [
  "meeting_report",
  "form",
  "article",
  "report",
  "letter",
  "email",
  "product_sheet",
  "procedure",
  "exhibit_card",
  "other",
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const analysisSchema = z.object({
  docType: z.enum(DOC_TYPES).describe("exhibit_card = a museum label or card describing one exhibit"),
  language: z.string().describe("ISO 639-1 code of the document's language, e.g. fr, en"),
  audience: z.string(),
  sections: z.array(z.object({ title: z.string(), blockIds: z.array(z.string()) })),
  readingLevel: z.string(),
  topics: z.array(z.string()),
});
export type Analysis = z.infer<typeof analysisSchema>;

export const editSchema = z.object({
  blockId: z.string(),
  kind: z.enum(["spelling", "grammar", "clarity", "simplify"]),
  original: z.string().describe("exact substring copied verbatim from the block"),
  suggestion: z.string().describe("replacement text for `original`"),
  reason: z.string(),
});
export type Edit = z.infer<typeof editSchema>;
export const editorSchema = z.object({ edits: z.array(editSchema) });

export const factSchema = z.object({
  entity: z.string(),
  attribute: z.string(),
  value: z.string(),
  normalizedValue: z
    .string()
    .describe("canonical form for comparison: dates YYYY-MM-DD, amounts '1250 EUR', counts '60', durations '6 months'"),
  blockId: z.string(),
  singleValued: z
    .boolean()
    .describe("true if the attribute can have only one value at a time (age, date, amount, count, deadline, place)"),
});
export type Fact = z.infer<typeof factSchema>;
export const factsSchema = z.object({ facts: z.array(factSchema) });

export const issueSchema = z.object({
  kind: z.enum(["contradiction", "missing", "kb_conflict"]),
  severity,
  description: z.string(),
  blockIds: z.array(z.string()),
  evidence: z.array(z.string()),
  kbSources: z.array(z.string()),
});
export type Issue = z.infer<typeof issueSchema>;

export const kbJudgeSchema = z.object({
  findings: z.array(
    z.object({
      factIndex: z.number().int().describe("index of the fact, as numbered in the prompt"),
      kind: z.enum(["kb_conflict", "missing"]),
      severity,
      description: z.string(),
      kbIds: z.array(z.string()).describe("ids of the reference excerpts that support the finding, without the kb: prefix"),
    }),
  ),
});

export const verifierSchema = z.object({
  verdicts: z.array(
    z.object({
      id: z.string(),
      keep: z.boolean(),
      // Groq strict mode requires every field, and a model once left this one out: placed early, always asked.
      quote: z
        .string()
        .describe('always present: "" except when dropping a "missing" finding, then the exact document text that gives the information'),
      confidence: z.number().describe("0 to 1: how sure you are that the finding (or claim) is correct and useful"),
      reason: z.string().describe("one short sentence"),
    }),
  ),
});
export type Verdict =z.infer<typeof verifierSchema>["verdicts"][number];

/** A finding or summary claim the Verifier removed, kept for the UI's "removed" list. */
export type RemovedFinding = { kind: "edit" | "issue" | "summary"; text: string; reason: string; confidence: number };

export const canonicalNamesSchema = z.object({
  pairs: z.array(z.object({ index: z.number().int(), entity: z.string(), attribute: z.string() })),
});
export type CanonicalPair = z.infer<typeof canonicalNamesSchema>["pairs"][number];

export const kbGateSchema = z.object({
  sources: z.array(
    z.object({
      source: z.string().describe("the reference source name, exactly as given"),
      applies: z.boolean(),
      reason: z.string().describe("one short sentence"),
    }),
  ),
});

// Eval judge (scripts/eval.ts): which findings match which expected / must-NOT items.
export const evalJudgeSchema = z.object({
  expected: z.array(z.object({ item: z.string(), foundBy: z.array(z.string()).describe("ids of matching findings") })),
  mustNot: z.array(z.object({ item: z.string(), violatedBy: z.array(z.string()).describe("ids of findings that do it") })),
});
export type EvalJudgement = z.infer<typeof evalJudgeSchema>;

export const askJudgeSchema = z.object({
  verdicts: z.array(z.object({ index: z.number().int(), correct: z.boolean(), reason: z.string() })),
});

export const checklistSchema = z.object({ fields: z.array(z.string()) });
export const missingSchema = z.object({
  fields: z.array(
    z.object({
      field: z.string().describe("the checklist field, copied exactly"),
      status: z.enum(["present", "vague", "absent"]),
      blockId: z.string().describe("present/vague: the block that contains it; absent: where it would belong, or empty"),
      quote: z.string().describe("present/vague: the exact text from that block; absent: empty"),
      entity: z.string().describe("what the field is about, short lowercase, in the document's language"),
      attribute: z.string().describe("the property, short lowercase, in the document's language"),
      description: z.string().describe("vague/absent: what is missing, one sentence; present: empty"),
      severity,
    }),
  ),
});
export type MissingCheck = z.infer<typeof missingSchema>["fields"][number];

const fieldValue = z.union([z.string(), z.number(), z.array(z.string()), z.null()]);
// Provider JSON schemas handle arrays better than open records, so the model returns key/value pairs.
export const structurerLlmSchema = z.object({
  schemaName: z.string(),
  fields: z.array(z.object({ key: z.string(), value: fieldValue })),
});
export type Structured = { schemaName: string; fields: Record<string, z.infer<typeof fieldValue>> };

export const reportLlmSchema = z.object({
  tldr: z.string(),
  summary: z.string(),
  keyPoints: z.array(z.string()),
});
export type Report = z.infer<typeof reportLlmSchema>;

// "incomplete" instead of a number when an agent the score depends on failed: a missing check is not a clean bill.
export type Score =
  | { status: "complete"; before: number; afterEdits: number }
  | { status: "incomplete"; failedAgents: string[] };
