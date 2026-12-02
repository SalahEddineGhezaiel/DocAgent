import { useState } from "react";
import type { AnalyzeResult } from "@/lib/orchestrator";
import type { RemovedFinding } from "@/lib/schemas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Decision } from "./DocumentView";
import { StructuredTable } from "./StructuredTable";
import { accentButton, KIND_LABEL, tint, type FindingKind } from "./theme";

export type FindingsTab = "improvements" | "consistency" | "structured" | "summary";

type Props = {
  result: AnalyzeResult;
  decisions: Record<number, Decision>;
  onDecide: (index: number, decision: Decision | null) => void;
  onAcceptAll: () => void;
  scoreNow: number | null;
  active: string | null;
  idFor: (key: string) => string;
  onSelect: (key: string) => void;
  tab: FindingsTab;
  onTab: (tab: FindingsTab) => void;
};

const KindBadge = ({ kind }: { kind: FindingKind }) => (
  <span
    className="rounded px-1.5 py-0.5 text-xs font-medium"
    style={{ backgroundColor: tint(kind, 18), color: `var(--da-${kind})` }}
  >
    {KIND_LABEL[kind]}
  </span>
);

const Failed = ({ agent }: { agent: string }) => (
  <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
    The {agent} agent failed, so this part is unavailable. See the agent trace for the error.
  </p>
);

export function FindingsList(p: Props) {
  const { result } = p;
  const pending = (result.edits ?? []).filter((_, i) => !p.decisions[i]).length;
  const cardStyle = (key: string) =>
    p.active === key ? { outline: "2px solid var(--da-accent)", outlineOffset: 1 } : undefined;

  return (
    <>
    <VerifierRemoved removed={result.removed} failed={result.failedAgents.includes("verifier")} />
    <Tabs value={p.tab} onValueChange={(v) => p.onTab(v as FindingsTab)}>
      <TabsList className="w-full flex-wrap group-data-horizontal/tabs:h-auto">
        <TabsTrigger value="improvements">Improvements {result.edits && `(${result.edits.length})`}</TabsTrigger>
        <TabsTrigger value="consistency">Consistency {result.issues && `(${result.issues.length})`}</TabsTrigger>
        <TabsTrigger value="structured">Data</TabsTrigger>
        <TabsTrigger value="summary">Summary</TabsTrigger>
      </TabsList>

      <TabsContent value="improvements" className="space-y-2 pt-2">
        {!result.edits ? (
          <Failed agent="Editor" />
        ) : result.edits.length === 0 ? (
          <p className="text-sm text-muted-foreground">No wording problems found.</p>
        ) : (
          <>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">{pending} pending</span>
              <Button size="sm" variant="outline" onClick={p.onAcceptAll} disabled={pending === 0}>
                Accept all
              </Button>
            </div>
            {result.edits.map((edit, i) => {
              const key = `e${i}`;
              const decision = p.decisions[i];
              return (
                <div
                  key={key}
                  id={p.idFor(`f-${key}`)}
                  onClick={() => p.onSelect(key)}
                  className="scroll-mt-4 cursor-pointer space-y-1.5 rounded-md border p-3 text-sm"
                  style={cardStyle(key)}
                >
                  <div className="flex items-center gap-2">
                    <KindBadge kind={edit.kind} />
                    <span className="font-mono text-xs text-muted-foreground">{edit.blockId}</span>
                    {decision && <Badge variant="outline" className="ml-auto">{decision}</Badge>}
                  </div>
                  <p>
                    <del className="text-muted-foreground">{edit.original}</del>
                    <span aria-hidden> → </span>
                    <ins className="no-underline font-medium">{edit.suggestion}</ins>
                  </p>
                  <p className="text-xs text-muted-foreground">{edit.reason}</p>
                  <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
                    {decision ? (
                      <Button size="sm" variant="ghost" onClick={() => p.onDecide(i, null)}>
                        Undo
                      </Button>
                    ) : (
                      <>
                        <Button size="sm" onClick={() => p.onDecide(i, "accepted")} style={accentButton}>
                          Accept
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => p.onDecide(i, "rejected")}>
                          Reject
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </TabsContent>

      <TabsContent value="consistency" className="space-y-2 pt-2">
        {!result.issues ? (
          <Failed agent="Consistency" />
        ) : result.issues.length === 0 ? (
          <p className="text-sm text-muted-foreground">No consistency problems found.</p>
        ) : (
          result.issues.map((issue, i) => {
            const key = `i${i}`;
            return (
              <div
                key={key}
                id={p.idFor(`f-${key}`)}
                onClick={() => p.onSelect(key)}
                className="scroll-mt-4 cursor-pointer space-y-1.5 rounded-md border p-3 text-sm"
                style={cardStyle(key)}
              >
                <div className="flex items-center gap-2">
                  <KindBadge kind={issue.kind} />
                  <Badge variant={issue.severity === "high" ? "destructive" : "secondary"}>{issue.severity}</Badge>
                  <span className="ml-auto font-mono text-xs text-muted-foreground">{issue.blockIds.join(" ")}</span>
                </div>
                <p>{issue.description}</p>
                {issue.evidence.length > 0 && (
                  <ul className="list-disc pl-5 text-xs text-muted-foreground">
                    {issue.evidence.map((ev, j) => (
                      <li key={j}>{ev}</li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })
        )}
      </TabsContent>

      <TabsContent value="structured" className="pt-2">
        {result.structured ? <StructuredTable data={result.structured} /> : <Failed agent="Structurer" />}
      </TabsContent>

      <TabsContent value="summary" className="space-y-3 pt-2 text-sm">
        <div className="rounded-md border p-3">
          {result.score.status === "complete" ? (
            <p>
              Quality score: <strong className="text-lg tabular-nums">{p.scoreNow}</strong>/100
              <span className="block text-xs text-muted-foreground">
                Before edits: {result.score.before} · if all edits are accepted: {result.score.afterEdits}
              </span>
            </p>
          ) : (
            <p role="alert" className="text-destructive">
              Quality score incomplete: {result.score.failedAgents.join(", ")} failed.
            </p>
          )}
        </div>
        {result.report ? (
          <>
            <p className="font-medium">{result.report.tldr}</p>
            <p>{result.report.summary}</p>
            <ul className="list-disc space-y-1 pl-5">
              {result.report.keyPoints.map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
          </>
        ) : (
          <Failed agent="Reporter" />
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t pt-3 text-xs">
          <dt className="text-muted-foreground">Type</dt>
          <dd>{result.analysis.docType}</dd>
          <dt className="text-muted-foreground">Language</dt>
          <dd>{result.analysis.language}</dd>
          <dt className="text-muted-foreground">Audience</dt>
          <dd>{result.analysis.audience}</dd>
          <dt className="text-muted-foreground">Reading level</dt>
          <dd>{result.analysis.readingLevel}</dd>
          <dt className="text-muted-foreground">Topics</dt>
          <dd>{result.analysis.topics.join(", ")}</dd>
        </dl>
      </TabsContent>
    </Tabs>
    </>
  );
}

const REMOVED_KIND = { edit: "Edit", issue: "Issue", summary: "Summary claim" } as const;

function VerifierRemoved({ removed, failed }: { removed: RemovedFinding[]; failed: boolean }) {
  const [open, setOpen] = useState(false);
  if (failed) {
    return <p className="mb-2 text-xs text-destructive">Verifier failed: findings below are unverified.</p>;
  }
  return (
    <div className="mb-2 text-xs text-muted-foreground">
      <span>Verifier: {removed.length} removed</span>
      {removed.length > 0 && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="ml-2 cursor-pointer underline">
          {open ? "Hide" : "Show"}
        </button>
      )}
      {open && (
        <ul className="mt-1 space-y-1">
          {removed.map((r, i) => (
            <li key={i} className="rounded border border-dashed p-2">
              <span className="font-medium">{REMOVED_KIND[r.kind]}:</span> <span className="line-through">{r.text}</span>
              <span className="block">
                {r.reason} (confidence {r.confidence.toFixed(2)})
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
