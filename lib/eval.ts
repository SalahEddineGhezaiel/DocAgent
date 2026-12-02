import { MODELS, generateStructured } from "./models.ts";
import { evalJudgeSchema, type EvalJudgement } from "./schemas.ts";
import type { AnalyzeResult } from "./orchestrator.ts";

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
    schema: evalJudgeSchema,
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
