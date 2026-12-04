// Runs the pipeline on every fixtures/*.md that has a *.expected.md answer key, has an LLM judge match
// the findings to the key, asks the key's "Ask questions" through the Ask feature and grades the answers.
// Prints found / missed / false positives, precision and recall, and Ask accuracy.
// Usage: npm run eval                 (all fixtures, one at a time)
//        npm run eval -- email-stage  (only fixtures whose name contains "email-stage")
//        npm run eval -- --no-ask     (skip the Ask questions, e.g. when the embedding quota is used up)
//        npm run eval -- --skip=doc-festival,long  (leave out fixtures whose name contains these)
import { readdir, readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import { runPipeline, type ProgressEvent } from "../lib/orchestrator.ts";
import { ask, type AskResult } from "../lib/ask.ts";
import { formatEmbeddingStats, resetEmbeddingStats } from "../lib/rag/embed.ts";
import { formatUsage } from "../lib/usage.ts";
import { findingsOf, formatAnswer, judge, judgeAsk, parseAskQuestions, scoreEval, type EvalScore } from "../lib/eval.ts";
// An LLM call that times out can leave a rejected fetch inside the AI SDK that nothing awaits; the call
// itself already failed over to the next model, so log it instead of letting it end the whole run.
process.on("unhandledRejection", (e) => console.error(`(ignored late SDK error: ${e instanceof Error ? e.message : String(e)})`));

// Fixtures run strictly one after another, with a pause so free-tier per-minute quotas can refill.
const PAUSE_BETWEEN_FIXTURES_MS = 20_000;

const args = process.argv.slice(2);
const skipAsk = args.includes("--no-ask");
const filter = args.find((a) => !a.startsWith("--")) ?? "";
const skip = (args.find((a) => a.startsWith("--skip="))?.slice(7) ?? "").split(",").filter(Boolean);
const files = (await readdir("fixtures"))
  .filter((f) => f.endsWith(".md") && !f.endsWith(".expected.md") && f.includes(filter) && !skip.some((s) => f.includes(s)))
  .sort();
type Row = { fixture: string; pipelineSeconds: number; checkSeconds: number; docType: string; score: EvalScore; askCorrect: number; askTotal: number; removed: number };
// Test-only reference documents (e.g. the festival rules): passed with every run on top of the live
// knowledge base, and the relevance gate decides which source applies to each fixture.
const testKnowledge = await Promise.all(
  (await readdir(path.join("fixtures", "knowledge")).catch(() => [] as string[]))
    .filter((f) => f.endsWith(".md"))
    .map(async (f) => ({ name: path.basename(f, ".md"), text: await readFile(path.join("fixtures", "knowledge", f), "utf8") })),
);
const rows: Row[] = [];
const crashed: string[] = [];
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

for (const [i, file] of files.entries()) {
  if (i > 0) await sleep(PAUSE_BETWEEN_FIXTURES_MS);
  const keyPath = path.join("fixtures", file.replace(/\.md$/, ".expected.md"));
  const answerKey = await readFile(keyPath, "utf8").catch(() => null);
  if (!answerKey) {
    console.log(`skip ${file}: no ${keyPath}`);
    continue;
  }
  const text = await readFile(path.join("fixtures", file), "utf8");
  process.stdout.write(`${file}: running pipeline… `);
  const start = Date.now();
  const notes: string[] = [];
  const failures: string[] = [];
  let result, judgement, pipelineSeconds;
  try {
    result = await runPipeline(text, (e: ProgressEvent) => {
      if (e.status !== "running") notes.push(...(e.notes ?? []));
      if (e.status !== "running") for (const m of e.models ?? []) if (m.error) failures.push(`${e.agent}/${m.step} ${m.model}${m.skipped ? " SKIPPED" : ` (${(m.ms / 1000).toFixed(1)} s)`}: ${m.error.slice(0, 140)}`);
      if (e.status === "failed") failures.push(`${e.agent} FAILED: ${(e.error ?? "").slice(0, 140)}`);
    }, { knowledgeBase: testKnowledge });
    pipelineSeconds = (Date.now() - start) / 1000; // what a user waits for; judge and Ask are timed apart
    process.stdout.write("judging… ");
    judgement = await judge(answerKey, findingsOf(result));
  } catch (e) {
    // A whole-run failure (e.g. every model timed out on the Analyst) is reported, not fatal to the eval.
    console.log(`ERROR: ${errorText(e)}`);
    crashed.push(file);
    continue;
  }
  const findings = findingsOf(result);
  const score = scoreEval(judgement, findings.map((f) => f.id));

  // Ask questions, one at a time. A failed request counts as a wrong answer and is reported as an error,
  // never as "not found" (which would look like a correct refusal).
  process.stdout.write("asking… ");
  const cases = skipAsk ? [] : parseAskQuestions(answerKey);
  const answers: (AskResult | Error)[] = [];
  for (const c of cases) answers.push(await ask({ question: c.question, text, knowledgeBase: testKnowledge }).catch((e) => new Error(errorText(e))));
  const answered = cases.flatMap((c, j) => (answers[j] instanceof Error ? [] : [{ c, j, a: answers[j] as AskResult }]));
  const judged = answered.length
    ? await judgeAsk(answered.map((x) => x.c), answered.map((x) => x.a)).catch(() => answered.map(() => ({ correct: false, reason: "judge failed" })))
    : [];
  const verdicts = cases.map((_, j) => {
    const answer = answers[j];
    return answer instanceof Error
      ? { correct: false, reason: `ERROR: ${answer.message.slice(0, 120)}` }
      : judged[answered.findIndex((x) => x.j === j)];
  });
  console.log("done");
  const checkSeconds = (Date.now() - start) / 1000 - pipelineSeconds!;
  rows.push({ fixture: file, pipelineSeconds: pipelineSeconds!, checkSeconds, docType: result.analysis.docType, score, askCorrect: verdicts.filter((v) => v.correct).length, askTotal: cases.length, removed: result.removed.length });

  for (const item of score.missed) console.log(`  MISSED    ${item}`);
  for (const item of score.mustNotHits) console.log(`  MUST-NOT  ${item}`);
  for (const id of score.falsePositives) console.log(`  FALSE+    ${findings.find((f) => f.id === id)!.text.slice(0, 140)}`);
  verdicts.forEach((v, j) => {
    const answer = answers[j];
    const shown = answer instanceof Error ? "ERROR" : formatAnswer(answer).slice(0, 160);
    if (!v.correct) console.log(`  ASK ✗     ${cases[j].question} → ${shown} (${v.reason})`);
  });
  for (const r of result.removed) console.log(`  REMOVED   ${r.kind}: ${r.text.slice(0, 110)} — ${r.reason.slice(0, 80)}`);
  for (const n of notes) console.log(`  note      ${n}`);
  console.log(`  providers: ${formatUsage(result.usage)}`);
  console.log(`  ${formatEmbeddingStats()}`);
  resetEmbeddingStats();
  for (const f of failures) console.log(`  FAILED    ${f}`);
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "—");
const table = rows.map(({ fixture, pipelineSeconds, checkSeconds, docType, score: s, askCorrect, askTotal, removed }) => ({
  fixture,
  docType,
  pipeline: `${pipelineSeconds.toFixed(0)} s`,
  "judge+ask": `${checkSeconds.toFixed(0)} s`,
  found: `${s.found}/${s.expected}`,
  missed: s.missed.length,
  "false pos.": s.falsePositives.length,
  "must-NOT hits": s.mustNotHits.length,
  precision: pct(s.findings - s.falsePositives.length, s.findings),
  recall: pct(s.found, s.expected),
  "verifier removed": removed,
  ask: askTotal ? `${askCorrect}/${askTotal}` : "—",
}));
console.log();
console.table(table);

const sum = (f: (r: Row) => number) => rows.reduce((n, r) => n + f(r), 0);
const findings = sum((r) => r.score.findings);
const falsePos = sum((r) => r.score.falsePositives.length);
console.log(
  `Overall: precision ${pct(findings - falsePos, findings)} (${findings - falsePos}/${findings} findings expected), ` +
    `recall ${pct(sum((r) => r.score.found), sum((r) => r.score.expected))} (${sum((r) => r.score.found)}/${sum((r) => r.score.expected)} expected items found), ` +
    `must-NOT hits ${sum((r) => r.score.mustNotHits.length)}, ` +
    `ask ${pct(sum((r) => r.askCorrect), sum((r) => r.askTotal))} (${sum((r) => r.askCorrect)}/${sum((r) => r.askTotal)} answers correct)`,
);
if (crashed.length) {
  console.log(`Not graded (the run failed): ${crashed.join(", ")}`);
  process.exitCode = 1;
}
