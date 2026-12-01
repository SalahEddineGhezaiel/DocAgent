import { ingest } from "./ingest.ts";
import { analyst } from "./agents/analyst.ts";
import { editor } from "./agents/editor.ts";
import { consistency } from "./agents/consistency.ts";
import { structurer } from "./agents/structurer.ts";
import { reporter } from "./agents/reporter.ts";
import { qualityScore } from "./score.ts";
import type { AnalyzeOptions, Analysis, Block, Edit, Issue, Report, Score, Structured } from "./schemas.ts";

export type AgentName = "analyst" | "editor" | "consistency" | "structurer" | "reporter";
export type ProgressEvent = {
  agent: AgentName;
  status: "running" | "done" | "failed";
  ms?: number;
  count?: number;
  error?: string;
};
export type AnalyzeResult = {
  blocks: Block[];
  analysis: Analysis;
  edits: Edit[] | null; // null = agent failed
  issues: Issue[] | null;
  structured: Structured | null;
  report: Report | null;
  score: Score;
  failedAgents: AgentName[];
};

/** One line of the /api/analyze NDJSON stream. */
export type StreamMessage =
  | ({ type: "progress" } & ProgressEvent)
  | { type: "result"; result: AnalyzeResult }
  | { type: "error"; error: string };

const errorMessage =(e: unknown) => (e instanceof Error ? e.message : String(e));

export async function runPipeline(
  text: string,
  onEvent: (e: ProgressEvent) => void = () => {},
  options: AnalyzeOptions = {},
): Promise<AnalyzeResult> {
  async function step<T>(agent: AgentName, fn: () => Promise<T>, count: (r: T) => number): Promise<T> {
    const start = Date.now();
    onEvent({ agent, status: "running" });
    try {
      const r = await fn();
      onEvent({ agent, status: "done", ms: Date.now() - start, count: count(r) });
      return r;
    } catch (e) {
      onEvent({ agent, status: "failed", ms: Date.now() - start, error: errorMessage(e) });
      throw e;
    }
  }
  const valueOrNull = <T>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : null);

  const blocks = ingest(text);
  if (!blocks.length) throw new Error("The document is empty.");

  // Every later agent needs the analysis, so an Analyst failure ends the run.
  const analysis = await step("analyst", () => analyst(blocks), (a) => a.sections.length);
  const lang = options.language || analysis.language;

  // shortcut: options.knowledgeBase is accepted but unused until the RAG check (phase 4).
  const [edits, issues, structured] = await Promise.allSettled([
    step("editor", () => editor(blocks, analysis, lang), (r) => r.length),
    step("consistency", () => consistency(blocks, analysis, lang), (r) => r.length),
    step("structurer", () => structurer(blocks, analysis, options.fields), (r) => Object.keys(r.fields).length),
  ]).then((rs) => [valueOrNull(rs[0]), valueOrNull(rs[1]), valueOrNull(rs[2])] as const);

  const failedAgents: AgentName[] = [];
  if (!edits) failedAgents.push("editor");
  if (!issues) failedAgents.push("consistency");
  if (!structured) failedAgents.push("structurer");

  // The score is built only from Editor + Consistency findings.
  const score: Score =
    edits && issues
      ? { status: "complete", before: qualityScore(issues, edits), afterEdits: qualityScore(issues, []) }
      : { status: "incomplete", failedAgents: failedAgents.filter((a) => a === "editor" || a === "consistency") };

  const report = await step(
    "reporter",
    () => reporter(blocks, edits ?? [], issues ?? [], failedAgents, lang),
    () => 1,
  ).catch(() => null);
  if (!report) failedAgents.push("reporter");

  return { blocks, analysis, edits, issues, structured, report, score, failedAgents };
}
