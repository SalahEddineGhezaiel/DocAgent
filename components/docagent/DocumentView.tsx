import type { ReactNode } from "react";
import type { Block, Edit, Issue } from "@/lib/schemas";
import { applyEdits } from "@/lib/apply-edits";
import { KIND_LABEL, tint } from "./theme";

export type Decision = "accepted" | "rejected";

type Props = {
  blocks: Block[];
  edits: Edit[];
  issues: Issue[];
  decisions: Record<number, Decision>;
  active: string | null;
  idFor: (key: string) => string;
  onSelect: (key: string) => void;
};

type Mark = { start: number; end: number; key: string; edit: Edit; accepted: boolean };

// Pending edits are highlighted on `original`, accepted ones on their `suggestion`; overlapping marks are skipped.
function marksFor(text: string, edits: { edit: Edit; index: number; decision?: Decision }[]): Mark[] {
  const marks: Mark[] = [];
  for (const { edit, index, decision } of edits) {
    if (decision === "rejected") continue;
    const needle = decision === "accepted" ? edit.suggestion : edit.original;
    const start = text.indexOf(needle);
    const end = start + needle.length;
    if (start < 0 || marks.some((m) => start < m.end && end > m.start)) continue;
    marks.push({ start, end, key: `e${index}`, edit, accepted: decision === "accepted" });
  }
  return marks.sort((a, b) => a.start - b.start);
}

export function DocumentView({ blocks, edits, issues, decisions, active, idFor, onSelect }: Props) {
  return (
    <div className="space-y-3 leading-relaxed">
      {blocks.map((block) => {
        const blockEdits = edits
          .map((edit, index) => ({ edit, index, decision: decisions[index] }))
          .filter((e) => e.edit.blockId === block.id);
        const text = applyEdits(
          block.text,
          blockEdits.filter((e) => e.decision === "accepted").map((e) => e.edit),
        );
        const blockIssues = issues.map((issue, i) => ({ issue, key: `i${i}` })).filter((x) => x.issue.blockIds.includes(block.id));
        const issueKind = blockIssues[0]?.issue.kind;

        const nodes: ReactNode[] = [];
        let pos = 0;
        for (const m of marksFor(text, blockEdits)) {
          nodes.push(text.slice(pos, m.start));
          nodes.push(
            <button
              key={m.key}
              type="button"
              onClick={() => onSelect(m.key)}
              title={`${KIND_LABEL[m.edit.kind]}: ${m.accepted ? "accepted" : m.edit.suggestion}`}
              className="cursor-pointer rounded-sm px-0.5 text-left"
              style={{
                backgroundColor: m.accepted ? "transparent" : tint(m.edit.kind, active === m.key ? 45 : 22),
                textDecoration: "underline",
                textDecorationColor: `var(--da-${m.edit.kind})`,
                textDecorationThickness: m.accepted ? 1 : 2,
                textDecorationStyle: m.accepted ? "dotted" : "solid",
              }}
            >
              {text.slice(m.start, m.end)}
            </button>,
          );
          pos = m.end;
        }
        nodes.push(text.slice(pos));

        const Tag = block.type === "heading" ? "h3" : "p";
        return (
          <div
            key={block.id}
            id={idFor(`b-${block.id}`)}
            className="relative scroll-mt-4 rounded-md border-l-4 py-1 pl-3 pr-1"
            style={{
              borderLeftColor: issueKind ? `var(--da-${issueKind})` : "transparent",
              backgroundColor: blockIssues.some((x) => x.key === active) ? tint(issueKind!, 10) : undefined,
            }}
          >
            <Tag className={block.type === "heading" ? "font-semibold" : block.type === "list_item" ? "pl-4 before:-ml-4 before:mr-2 before:content-['•']" : ""}>
              {nodes}
            </Tag>
            {blockIssues.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {blockIssues.map(({ issue, key }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSelect(key)}
                    className="cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium"
                    style={{ backgroundColor: tint(issue.kind, 18), color: `var(--da-${issue.kind})` }}
                  >
                    {KIND_LABEL[issue.kind]}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
