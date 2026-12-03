import { generateStructured, verifierModels, type OnModel, type Provider } from "../models.ts";
import { formatBlocks } from "../ingest.ts";
import {
  verifierSchema,
  type Block,
  type Edit,
  type Issue,
  type RemovedFinding,
  type Report,
  type Verdict,
} from "../schemas.ts";

const FINDINGS_SYSTEM = `You are a strict reviewer of findings produced by other models about a document.
You receive an excerpt of the document: the blocks the findings cite, plus the headings ([b1] …; "##" marks a heading, "-" a list item), and numbered findings. Judge only the findings listed under "Judge these"; the others are context.
For each one return keep, a confidence from 0 to 1 that it is correct and useful, and a short reason. Drop it (keep = false) when:
- it reports the same problem as another finding (keep the clearest one, drop the others);
- it is an edit that adds, removes or changes meaning, facts, names, numbers or dates, or rewrites text that was already correct and clear (a spelling or grammar correction that keeps the meaning is exactly what edits are for: keep it when the original really is wrong; a "simplify" edit that splits or shortens a long sentence, about 35 words or more, is useful even when the original is grammatical: keep it when the suggestion keeps the meaning);
- it cites a reference excerpt that does not support it, or applies a rule to something the rule is not about;
- the blocks it cites do not support it.
"missing" findings follow one rule only: drop one ONLY if the document actually gives the information, and put the exact text that gives it in quote. Never drop a missing item because you think the field is not required: the checklist and the reference rules decide what is required. Otherwise keep it.
quote is empty for every other verdict.`;

const SUMMARY_SYSTEM = `You check a summary of a document against the document.
You receive the document (for a long one, an excerpt: the blocks the problems cite plus the headings), the problems found in it, and numbered summary claims.
For each claim return keep, a confidence from 0 to 1 that it is supported, and a short reason. A claim is supported when the blocks or the listed problems state it. Drop (keep = false) a claim that contradicts them, or that adds a fact, a date, a number, a cause or a judgement about something they cover but do not state. A claim about a part of the document you are not shown: keep it, you cannot show it is wrong. Leave quote empty.`;

/** The Verifier drops a finding it marks keep = false, or keeps with a confidence below this. */
export const MIN_CONFIDENCE = 0.6;

const confidenceOf = (v: Verdict) => Math.min(1, Math.max(0, v.confidence));
const rejects = (v: Verdict | undefined) => Boolean(v && (!v.keep || confidenceOf(v) < MIN_CONFIDENCE));

const describeEdit = (e: Edit) => `edit/${e.kind} [${e.blockId}] "${e.original}" → "${e.suggestion}" (${e.reason})`;
const describeIssue = (i: Issue) =>
  `${i.kind} (${i.severity}) [${i.blockIds.join(", ")}] ${i.description}` +
  (i.evidence.length ? ` — evidence: ${i.evidence.join(" | ")}` : "");

/**
 * Applies the verdicts. Guards: a contradiction is proven in code from canonical values, so it is never
 * dropped; a finding without a verdict is kept (a reviewer that skipped it has not shown it is wrong);
 * a "missing" finding is dropped only with a quote that really is in the document (proof it is present).
 */
export function applyVerdicts(edits: Edit[], issues: Issue[], verdicts: Verdict[], blocks: Block[]) {
  const byId = new Map(verdicts.map((v) => [v.id, v]));
  const removed: RemovedFinding[] = [];
  const quoted = (v: Verdict) => Boolean(v.quote.trim()) && blocks.some((b) => b.text.includes(v.quote.trim()));
  const keep = <T>(item: T, id: string, kind: "edit" | "issue", text: string) => {
    const v = byId.get(id);
    if (!rejects(v)) return true;
    if ((item as Issue).kind === "missing" && !quoted(v!)) return true;
    const proof = (item as Issue).kind === "missing" ? ` Present: "${v!.quote.trim()}"` : "";
    removed.push({ kind, text, reason: v!.reason + proof, confidence: confidenceOf(v!) });
    return false;
  };
  return {
    edits: edits.filter((e, i) => keep(e, `e${i}`, "edit", describeEdit(e))),
    issues: issues.filter((x, i) => x.kind === "contradiction" || keep(x, `i${i}`, "issue", describeIssue(x))),
    removed,
  };
}

/** Which family produced each finding: the trace's model for that step. Code-made contradictions have none. */
export type Producers = { edits?: Provider; missing?: Provider; kbJudge?: Provider };
const producerOf = (id: string, issues: Issue[], p: Producers): Provider | null => {
  if (id.startsWith("e")) return p.edits ?? "groq";
  const issue = issues[Number(id.slice(1))];
  if (issue.kind === "contradiction") return null;
  return (issue.kbSources.length ? p.kbJudge : p.missing) ?? "groq";
};

/**
 * The blocks the findings cite, plus every heading for orientation, in document order: the Verifier
 * and the summary check see this excerpt instead of the whole document (Groq counts tokens per minute).
 */
export const citedExcerpt = (blocks: Block[], blockIds: string[]) => {
  const cited = new Set(blockIds);
  return blocks.filter((b) => cited.has(b.id) || b.type === "heading");
};

export async function verifyFindings(blocks: Block[], edits: Edit[], issues: Issue[], producers: Producers, onModel: OnModel) {
  const all = [...edits.map((e, i) => [`e${i}`, describeEdit(e)]), ...issues.map((x, i) => [`i${i}`, describeIssue(x)])];
  const excerpt = formatBlocks(citedExcerpt(blocks, [...edits.map((e) => e.blockId), ...issues.flatMap((i) => i.blockIds)]));
  // One call per producing family, each judged by the other family; every call sees all findings for duplicates.
  const groups = Map.groupBy(
    all.filter(([id]) => producerOf(id, issues, producers)),
    ([id]) => producerOf(id, issues, producers)!,
  );
  const verdicts = (
    await Promise.all(
      [...groups].map(async ([family, judged]) => {
        const output = await generateStructured(verifierModels(family), `findings (${family} → other family)`, onModel, {
          system: FINDINGS_SYSTEM,
          prompt:
            `Document excerpt:\n${excerpt}\n\nAll findings:\n${all.map(([id, t]) => `${id}: ${t}`).join("\n")}\n\n` +
            `Judge these: ${judged.map(([id]) => id).join(", ")}`,
          schema: verifierSchema, maxOutputTokens: 2000,
    emptyIf: (o) => !o.verdicts.length && "no verdicts",
        });
        const ids = new Set(judged.map(([id]) => id));
        return output.verdicts.filter((v) => ids.has(v.id)); // a family's reviewer only decides for its own group
      }),
    )
  ).flat();
  return applyVerdicts(edits, issues, verdicts, blocks);
}

/**
 * Checks the Reporter's claims. Unsupported key points are removed; if the tldr or the summary is
 * unsupported, `regenerate` lists the claims to avoid so the caller can ask the Reporter again.
 */
export async function verifySummary(report: Report, blocks: Block[], issues: Issue[], producer: Provider | undefined, onModel: OnModel) {
  const claims: [string, string][] = [["tldr", report.tldr], ["summary", report.summary], ...report.keyPoints.map((k, i) => [`k${i}`, k] as [string, string])];
  // A summary covers the whole document: shown only an excerpt, models dropped true claims about the rest.
  // So the whole document goes to this check, unless it is long (~2 000 tokens): then the cited excerpt.
  const shown = blocks.reduce((n, b) => n + b.text.length, 0) <= 7_000 ? blocks : citedExcerpt(blocks, issues.flatMap((i) => i.blockIds));
  const output = await generateStructured(verifierModels(producer), "summary-check", onModel, {
    system: SUMMARY_SYSTEM,
    prompt:
      `${shown.length < blocks.length ? "Document excerpt" : "Document"}:\n${formatBlocks(shown)}\n\nProblems found:\n${issues.map((i) => `- ${describeIssue(i)}`).join("\n") || "none"}\n\n` +
      `Claims:\n${claims.map(([id, t]) => `${id}: ${t}`).join("\n")}`,
    schema: verifierSchema, maxOutputTokens: 2000,
    emptyIf: (o) => !o.verdicts.length && "no verdicts",
  });
  const byId = new Map(output.verdicts.map((v) => [v.id, v]));
  const removed: RemovedFinding[] = claims
    .filter(([id]) => rejects(byId.get(id)))
    .map(([id, text]) => ({ kind: "summary", text, reason: byId.get(id)!.reason, confidence: confidenceOf(byId.get(id)!) }));
  return {
    report: { ...report, keyPoints: report.keyPoints.filter((_, i) => !rejects(byId.get(`k${i}`))) },
    regenerate: ["tldr", "summary"].filter((id) => rejects(byId.get(id))).map((id) => claims.find(([c]) => c === id)![1]),
    removed,
  };
}
