// Runs the pipeline on every fixtures/*.md that has a *.expected.md answer key, has an LLM judge match
// the findings to the key, and prints found / missed / false positives plus precision and recall.
// Usage: npm run eval                 (all fixtures, one at a time)
//        npm run eval -- email-stage  (only fixtures whose name contains "email-stage")
import { readdir, readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import { runPipeline, type ProgressEvent } from "../lib/orchestrator.ts";
import { findingsOf, judge, scoreEval, type EvalScore } from "../lib/eval.ts";

// Fixtures run strictly one after another, with a pause so free-tier per-minute quotas can refill.
const PAUSE_BETWEEN_FIXTURES_MS = 20_000;

const filter = process.argv[2] ?? "";
const files = (await readdir("fixtures"))
  .filter((f) => f.endsWith(".md") && !f.endsWith(".expected.md") && f.includes(filter))
  .sort();
const rows: { fixture: string; seconds: number; docType: string; score: EvalScore; notes: string[]; failed: string[] }[] = [];
const crashed: string[] = [];

for (const [i, file] of files.entries()) {
  if (i > 0) await sleep(PAUSE_BETWEEN_FIXTURES_MS);
  const keyPath = path.join("fixtures", file.replace(/\.md$/, ".expected.md"));
  const answerKey = await readFile(keyPath, "utf8").catch(() => null);
  if (!answerKey) {
    console.log(`skip ${file}: no ${keyPath}`);
    continue;
  }
  process.stdout.write(`${file}: running pipeline… `);
  const start = Date.now();
  const notes: string[] = [];
  let result, judgement;
  try {
    result = await runPipeline(await readFile(path.join("fixtures", file), "utf8"), (e: ProgressEvent) => {
      if (e.status !== "running") notes.push(...(e.notes ?? []));
    });
    process.stdout.write("judging… ");
    judgement = await judge(answerKey, findingsOf(result));
  } catch (e) {
    // A whole-run failure (e.g. every model timed out on the Analyst) is reported, not fatal to the eval.
    console.log(`ERROR: ${e instanceof Error ? e.message : String(e)}`);
    crashed.push(file);
    continue;
  }
  const seconds = (Date.now() - start) / 1000;
  const findings = findingsOf(result);
  const score = scoreEval(judgement, findings.map((f) => f.id));
  console.log("done");
  rows.push({ fixture: file, seconds, docType: result.analysis.docType, score, notes, failed: result.failedAgents });

  for (const item of score.missed) console.log(`  MISSED    ${item}`);
  for (const item of score.mustNotHits) console.log(`  MUST-NOT  ${item}`);
  for (const id of score.falsePositives) console.log(`  FALSE+    ${findings.find((f) => f.id === id)!.text.slice(0, 140)}`);
  for (const n of notes) console.log(`  note      ${n}`);
  if (result.failedAgents.length) console.log(`  FAILED AGENTS: ${result.failedAgents.join(", ")}`);
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "—");
const table = rows.map(({ fixture, seconds, docType, score: s }) => ({
  fixture,
  docType,
  time: `${seconds.toFixed(0)} s`,
  found: `${s.found}/${s.expected}`,
  missed: s.missed.length,
  "false pos.": s.falsePositives.length,
  "must-NOT hits": s.mustNotHits.length,
  precision: pct(s.findings - s.falsePositives.length, s.findings),
  recall: pct(s.found, s.expected),
}));
console.log();
console.table(table);

const sum = (f: (s: EvalScore) => number) => rows.reduce((n, r) => n + f(r.score), 0);
const findings = sum((s) => s.findings);
console.log(
  `Overall: precision ${pct(findings - sum((s) => s.falsePositives.length), findings)} ` +
    `(${findings - sum((s) => s.falsePositives.length)}/${findings} findings expected), ` +
    `recall ${pct(sum((s) => s.found), sum((s) => s.expected))} (${sum((s) => s.found)}/${sum((s) => s.expected)} expected items found), ` +
    `must-NOT hits ${sum((s) => s.mustNotHits.length)}`,
);
if (crashed.length) {
  console.log(`Not graded (the run failed): ${crashed.join(", ")}`);
  process.exitCode = 1;
}
