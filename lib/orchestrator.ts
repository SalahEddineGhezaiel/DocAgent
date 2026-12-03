import { ingest } from "./ingest.ts";
import { analyst } from "./agents/analyst.ts";
import { editor } from "./agents/editor.ts";
import { consistency } from "./agents/consistency.ts";
import { structurer } from "./agents/structurer.ts";
import { reporter } from "./agents/reporter.ts";
import { verifyFindings, verifySummary } from "./agents/verifier.ts";
import { qualityScore } from "./score.ts";
import type { AnalyzeOptions, Analysis, Block, Edit, Issue, RemovedFinding, Report, Score, Structured } from "./schemas.ts";
import type { ModelUse, OnModel } from "./models.ts";
import { usageByProvider, type ProviderUsage } from "./usage.ts";

export type AgentName = "analyst" | "editor" | "consistency" | "structurer" | "verifier" | "reporter";
export type ProgressEvent = {
  agent: AgentName;
  status: "running" | "done" | "failed";
  ms?: number;
  count?: number;
  error?: string;
  /** Model attempts so far, per step (agents using callWithFallback). Failed attempts carry `error`. */
  models?: ModelUse[];
  /** Short decisions worth showing, e.g. "Knowledge base not applicable to this document". */
  notes?: string[];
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
  /** What the Verifier removed (findings and summary claims), for the UI's "removed" list. */
  removed: RemovedFinding[];
  /** Calls, failed calls and tokens per provider (groq, gemini, openrouter) for this run. */
  usage: ProviderUsage;
};

/** One line of the /api/analyze NDJSON stream. */
export type StreamMessage =
  | ({ type: "progress" } & ProgressEvent)
  | { type: "result"; result: AnalyzeResult }
  | { type: "error"; error: string };

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function runPipeline(
  text: string,
  onEvent: (e: ProgressEvent) => void = () => {},
  options: AnalyzeOptions = {},
): Promise<AnalyzeResult> {
  async function step<T>(
    agent: AgentName,
    fn: (onModel: OnModel, note: (message: string) => void) => Promise<T>,
    count: (r: T) => number,
  ): Promise<T> {
    const start = Date.now();
    const models: ModelUse[] = (modelsUsed[agent] = []);
    const notes: string[] = [];
    const extra = () => ({ ...(models.length > 0 && { models: [...models] }), ...(notes.length > 0 && { notes: [...notes] }) });
    onEvent({ agent, status: "running" });
    // Each finished model attempt and note is streamed right away, so the trace shows steps and fallbacks live.
    const onModel: OnModel = (use) => {
      models.push(use);
      onEvent({ agent, status: "running", ...extra() });
    };
    const note = (message: string) => {
      notes.push(message);
      onEvent({ agent, status: "running", ...extra() });
    };
    try {
      const r = await fn(onModel, note);
      onEvent({ agent, status: "done", ms: Date.now() - start, count: count(r), ...extra() });
      return r;
    } catch (e) {
      onEvent({ agent, status: "failed", ms: Date.now() - start, error: errorMessage(e), ...extra() });
      throw e;
    }
  }
  const modelsUsed: Partial<Record<AgentName, ModelUse[]>> = {};
  // The model that answered a step, from the trace: the Verifier uses it to pick the other family.
  const answeredBy = (agent: AgentName, stepName: string) =>
    modelsUsed[agent]?.filter((m) => m.step === stepName && !m.error).at(-1)?.provider;
  const valueOrNull = <T>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : null);

  const blocks = ingest(text);
  if (!blocks.length) throw new Error("The document is empty.");

  // Every later agent needs the analysis, so an Analyst failure ends the run.
  const analysis = await step("analyst", (onModel) => analyst(blocks, onModel), (a) => a.sections.length);
  const lang = options.language || analysis.language;

  const [rawEdits, rawIssues, structured] = await Promise.allSettled([
    step("editor", (onModel) => editor(blocks, analysis, lang, onModel), (r) => r.length),
    step(
      "consistency",
      (onModel, note) => consistency(blocks, analysis, lang, onModel, note, options.knowledgeBase),
      (r) => r.length,
    ),
    step("structurer", (onModel) => structurer(blocks, analysis, onModel, options.fields), (r) => Object.keys(r.fields).length),
  ]).then((rs) => [valueOrNull(rs[0]), valueOrNull(rs[1]), valueOrNull(rs[2])] as const);

  const failedAgents: AgentName[] = [];
  if (!rawEdits) failedAgents.push("editor");
  if (!rawIssues) failedAgents.push("consistency");
  if (!structured) failedAgents.push("structurer");

  // Verifier: each finding checked by the other model family. If it fails, the findings stay, unverified.
  const removed: RemovedFinding[] = [];
  const verified = await step(
    "verifier",
    (onModel) =>
      verifyFindings(
        blocks,
        rawEdits ?? [],
        rawIssues ?? [],
        {
          edits: rawEdits ? answeredBy("editor", "edits") : undefined,
          missing: answeredBy("consistency", "missing"),
          kbJudge: answeredBy("consistency", "kb-judge"),
        },
        onModel,
      ),
    (r) => r.removed.length,
  ).catch(() => null);
  if (!verified) failedAgents.push("verifier");
  removed.push(...(verified?.removed ?? []));
  const edits = rawEdits && (verified?.edits ?? rawEdits);
  const issues = rawIssues && (verified?.issues ?? rawIssues);

  // The score is built only from Editor + Consistency findings, after verification.
  const score: Score =
    edits && issues
      ? { status: "complete", before: qualityScore(issues, edits), afterEdits: qualityScore(issues, []) }
      : { status: "incomplete", failedAgents: failedAgents.filter((a) => a === "editor" || a === "consistency") };

  const report = await step(
    "reporter",
    async (onModel, note) => {
      const draft = await reporter(blocks, edits ?? [], issues ?? [], failedAgents, lang, onModel);
      try {
        const check = await verifySummary(draft, blocks, issues ?? [], answeredBy("reporter", "summary"), onModel);
        removed.push(...check.removed);
        if (!check.regenerate.length) return check.report;
        note(`Summary regenerated without ${check.regenerate.length} unsupported claim(s)`);
        // shortcut: the regenerated summary is not checked again; loop if one retry proves not enough.
        return await reporter(blocks, edits ?? [], issues ?? [], failedAgents, lang, onModel, check.regenerate);
      } catch (e) {
        note(`Summary not verified: ${errorMessage(e)}`);
        return draft;
      }
    },
    () => 1,
  ).catch(() => null);
  if (!report) failedAgents.push("reporter");

  const usage = usageByProvider(Object.values(modelsUsed).flat());
  return { blocks, analysis, edits, issues, structured, report, score, failedAgents, removed, usage };
}
