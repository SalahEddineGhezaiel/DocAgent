import { MODELS, generateStructured } from "./models.ts";
import { askJudgeSchema, evalJudgeSchema, type EvalJudgement } from "./schemas.ts";
import type { AnalyzeResult } from "./orchestrator.ts";
import type { AskResult } from "./ask.ts";

const ASK_JUDGE_SYSTEM = `You grade answers to questions about a document against expected answers.
An answer is correct when it states the expected facts (wording and language may differ) and cites the expected kind of source: [block] means a document block (id like "b4"), [kb] means a knowledge-base excerpt (id starting with "kb:").
If the expected answer says the answer must NOT cite the knowledge base, any "kb:" citation makes it incorrect.
If the expected answer is "not found", the answer is correct only if it is NOT FOUND.
If the expected answer says the answer mentions both values, giving only one of them is incorrect.
Extra correct details are fine; a wrong or invented fact makes the answer incorrect.
Return one verdict per question, with its index.`;

export type AskCase = { question: string; expected: string };

/** The rows of the answer key's "## Ask questions" table (our own fixture format, not model output). */
export function parseAskQuestions(answerKey: string): AskCase[] {
  const section = answerKey.split(/^## /m).find((s) => s.startsWith("Ask questions"));
  if (!section) return [];
  return section
    .split("\n")
    .filter((line) => line.startsWith("|") && !/^\|\s*-/.test(line))
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()))
    .filter(([question]) => question && question !== "Question")
    .map(([question, expected]) => ({ question, expected }));
}

const formatAnswer = (r: AskResult) =>
  r.found ? r.sentences.map((s) => `${s.text} [${s.citations.join(", ")}]`).join(" ") : "NOT FOUND";

export async function judgeAsk(cases: AskCase[], answers: AskResult[]) {
  const output = await generateStructured(MODELS.evalJudge, "ask-judge", () => {}, {
    system: ASK_JUDGE_SYSTEM,
    prompt: cases
      .map((c, i) => `${i}. Question: ${c.question}\n   Expected: ${c.expected}\n   Answer: ${formatAnswer(answers[i])}`)
      .join("\n\n"),
    schema: askJudgeSchema, maxOutputTokens: 1500,
  });
  // A question without a verdict counts as wrong.
  return cases.map((_, i) => output.verdicts.find((v) => v.index === i) ?? { index: i, correct: false, reason: "no verdict" });
}

export { formatAnswer };

const JUDGE_SYSTEM = `You grade a document checker against an answer key.
You receive the answer key (Markdown) and the checker's findings, each with an id.
Use only the rows of two sections of the key: "Expected findings" and "Must NOT flag". Ignore every other section.
- expected: one entry per row of "Expected findings", item = that row's description. foundBy = ids of the findings that report the same problem at the same place. Wording and language may differ; a finding about a different problem does not match.
- mustNot: one entry per row of "Must NOT flag", item = that row's description. violatedBy = ids of the findings that do what the row forbids.
Each finding goes in at most one place: it matches an expected row, or it violates a must-NOT row, or neither. A finding that matches an expected row does not violate a must-NOT row.
Only use ids from the findings list.`;

export type Finding = { id: string; text: string };

/** Edits (e0, e1, …) and issues (i0, i1, …) as one list of short descriptions for the judge. */
export function findingsOf(result: AnalyzeResult): Finding[] {
  return [
    ...(result.edits ?? []).map((e, i) => ({
      id: `e${i}`,
      text: `edit/${e.kind} [${e.blockId}] "${e.original}" → "${e.suggestion}" (${e.reason})`,
    })),
    ...(result.issues ?? []).map((x, i) => ({
      id: `i${i}`,
      text:
        `${x.kind} (${x.severity}) [${x.blockIds.join(", ")}] ${x.description}` +
        (x.kbSources.length ? ` — cites ${x.kbSources.map((s) => `kb:${s}`).join(", ")}` : ""),
    })),
  ];
}

export function judge(answerKey: string, findings: Finding[]): Promise<EvalJudgement> {
  return generateStructured(MODELS.evalJudge, "eval-judge", () => {}, {
    system: JUDGE_SYSTEM,
    prompt: `# Answer key\n\n${answerKey}\n\n# Findings\n\n${findings.map((f) => `${f.id}: ${f.text}`).join("\n") || "(none)"}`,
    schema: evalJudgeSchema, maxOutputTokens: 2500,
  });
}

export type EvalScore = {
  expected: number;
  found: number;
  missed: string[];
  findings: number;
  falsePositives: string[]; // finding ids matching no expected item, or doing something the key forbids
  mustNotHits: string[]; // "Must NOT flag" rows that were violated
};

/** Counts from the judge's matching. Ids the judge made up are ignored; a forbidden finding never counts as a match. */
export function scoreEval(judgement: EvalJudgement, findingIds: string[]): EvalScore {
  const valid = (ids: string[]) => ids.filter((id) => findingIds.includes(id));
  const forbidden = new Set(judgement.mustNot.flatMap((m) => valid(m.violatedBy)));
  const matchedBy = judgement.expected.map((e) => valid(e.foundBy).filter((id) => !forbidden.has(id)));
  const matched = new Set(matchedBy.flat());
  return {
    expected: judgement.expected.length,
    found: matchedBy.filter((ids) => ids.length).length,
    missed: judgement.expected.filter((_, i) => !matchedBy[i].length).map((e) => e.item),
    findings: findingIds.length,
    falsePositives: findingIds.filter((id) => !matched.has(id)),
    mustNotHits: judgement.mustNot.filter((m) => valid(m.violatedBy).length).map((m) => m.item),
  };
}
