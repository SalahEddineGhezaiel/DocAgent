"use client";

import { useEffect, useId, useState, type DragEvent } from "react";
import { Toaster, toast } from "sonner";
import { Upload } from "lucide-react";
import type { AgentName, AnalyzeResult, ProgressEvent, StreamMessage } from "@/lib/orchestrator";
import type { AnalyzeRequest } from "@/lib/schemas";
import { qualityScore } from "@/lib/score";
import { calmError } from "@/lib/usage";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AgentTrace } from "./AgentTrace";
import { AskPanel } from "./AskPanel";
import { DocumentView, type Decision } from "./DocumentView";
import { FindingsList, type FindingsTab } from "./FindingsList";
import { accentButton, themeVars, type DocAgentTheme } from "./theme";

export type DocAgentProps = {
  /** Extra reference documents the analyzed document is checked against. */
  knowledgeBase?: { name: string; text: string }[];
  /** Structured-data fields to extract. Empty or missing: auto-detected from the document type. */
  fields?: string[];
  /** Language for explanations and the summary, e.g. "en" or "fr". Default: the document's language. */
  language?: string;
  /** Colors (any CSS color) for the accent and each finding kind. */
  theme?: DocAgentTheme;
  /**
   * Sample documents shown as "Load example" buttons. With `saved` (a previous run's result and trace,
   * e.g. from `npm run save-example`), the example is shown instantly instead of being analyzed live.
   */
  examples?: { label: string; text: string; saved?: SavedRun }[];
  className?: string;
};

export type SavedRun = { result: AnalyzeResult; trace: Partial<Record<AgentName, ProgressEvent>> };

const TEXT_FILE = /\.(md|markdown|txt)$/i;

export function DocAgent({ knowledgeBase, fields, language, theme, examples = [], className }: DocAgentProps) {
  const uid = useId();
  const idFor = (key: string) => `${uid}-${key}`;

  const [text, setText] = useState("");
  const [running, setRunning] = useState(false);
  const [trace, setTrace] = useState<Partial<Record<AgentName, ProgressEvent>>>({});
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [decisions, setDecisions] = useState<Record<number, Decision>>({});
  const [active, setActive] = useState<string | null>(null);
  const [tab, setTab] = useState<FindingsTab>("improvements");
  // The text that was analyzed: Ask uses it (not the editable textarea) so block ids keep matching.
  const [analyzed, setAnalyzed] = useState({ text: "", run: 0 });
  // True while the panels show a saved example run rather than a live analysis.
  const [showingSaved, setShowingSaved] = useState(false);

  function loadExample(ex: NonNullable<DocAgentProps["examples"]>[number]) {
    setText(ex.text);
    if (!ex.saved) return;
    setTrace(ex.saved.trace);
    setResult(ex.saved.result);
    setDecisions({});
    setActive(null);
    setAnalyzed((a) => ({ text: ex.text, run: a.run + 1 }));
    setShowingSaved(true);
  }

  function handle(msg: StreamMessage) {
    if (msg.type === "progress") {
      setTrace((t) => ({ ...t, [msg.agent]: msg }));
      if (msg.status === "failed") toast.error(`${msg.agent} failed`, { description: calmError(msg.models ?? []) });
    } else if (msg.type === "result") {
      setResult(msg.result);
    } else {
      toast.error("Analysis failed", { description: msg.error });
    }
  }

  async function analyze() {
    setShowingSaved(false);
    setRunning(true);
    setTrace({});
    setResult(null);
    setDecisions({});
    setActive(null);
    setAnalyzed((a) => ({ text, run: a.run + 1 }));
    try {
      const body: AnalyzeRequest = { text, language, fields, knowledgeBase };
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `HTTP ${res.status}`);
      }
      // NDJSON: one StreamMessage per line; a chunk can end mid-line, so keep the tail in `buffer`.
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) if (line.trim()) handle(JSON.parse(line) as StreamMessage);
      }
    } catch (e) {
      toast.error("Analysis failed", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setRunning(false);
    }
  }

  async function loadFile(file: File | undefined) {
    if (!file) return;
    if (!TEXT_FILE.test(file.name)) {
      toast.error("Unsupported file", { description: "For now only .md and .txt files can be loaded." });
      return;
    }
    setText(await file.text());
  }

  const blockOf = (key: string) =>
    key.startsWith("e") ? result?.edits?.[+key.slice(1)]?.blockId : result?.issues?.[+key.slice(1)]?.blockIds[0];
  // Scroll after React commits, so a tab switched in the same click is already rendered.
  // A fresh object each time re-triggers the effect even for the same target.
  const [scrollTarget, setScrollTarget] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (scrollTarget) document.getElementById(scrollTarget.id)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [scrollTarget]);
  const scrollTo = (id: string) => setScrollTarget({ id });

  // Clicked in the document: open the right tab and scroll to the finding.
  function selectFromDocument(key: string) {
    setActive(key);
    setTab(key.startsWith("e") ? "improvements" : "consistency");
    scrollTo(idFor(`f-${key}`));
  }
  // Clicked in the findings list: scroll the document to the block.
  function selectFromFindings(key: string) {
    setActive(key);
    const block = blockOf(key);
    if (block) scrollTo(idFor(`b-${block}`));
  }

  const decide = (index: number, decision: Decision | null) =>
    setDecisions((d) => {
      const next = { ...d };
      if (decision) next[index] = decision;
      else delete next[index]; // undo = back to pending
      return next;
    });
  // Accepts every pending edit; edits already rejected stay rejected.
  const acceptAll = () =>
    setDecisions((d) => ({ ...Object.fromEntries((result?.edits ?? []).map((_, i) => [i, "accepted" as const])), ...d }));

  const scoreNow =
    result?.edits && result.issues
      ? qualityScore(result.issues, result.edits.filter((_, i) => decisions[i] !== "accepted"))
      : null;

  return (
    <div className={cn("space-y-4", className)} style={themeVars(theme)}>
      <Toaster richColors position="bottom-right" />

      <section
        className="space-y-2"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          loadFile(e.dataTransfer.files[0]);
        }}
      >
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste a document here, or drop a .md / .txt file…"
          aria-label="Document to analyze"
          className="min-h-40 font-mono text-sm"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={analyze} disabled={running || !text.trim()} style={accentButton}>
            {running ? "Analyzing…" : "Analyze"}
          </Button>
          <Button variant="outline" render={<label />} nativeButton={false} className="cursor-pointer">
            <Upload /> Upload .md / .txt
            <input
              type="file"
              accept=".md,.markdown,.txt,text/plain,text/markdown"
              className="sr-only"
              onChange={(e) => {
                loadFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </Button>
          {examples.map((ex) => (
            <Button key={ex.label} variant="ghost" onClick={() => loadExample(ex)} disabled={running}>
              Load example: {ex.label}
            </Button>
          ))}
        </div>
      </section>

      {showingSaved && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-4 py-2 text-sm">
          <span>Example result, from a saved run: shown instantly, no models called.</span>
          <Button size="sm" variant="outline" onClick={analyze} disabled={running}>
            Re-run live
          </Button>
        </div>
      )}

      {(running || result || Object.keys(trace).length > 0) && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_16rem]">
          <section aria-label="Document" className="rounded-lg border p-4 lg:max-h-[75vh] lg:overflow-y-auto">
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Document</h2>
            {result ? (
              <DocumentView
                blocks={result.blocks}
                edits={result.edits ?? []}
                issues={result.issues ?? []}
                decisions={decisions}
                active={active}
                idFor={idFor}
                onSelect={selectFromDocument}
              />
            ) : (
              <p className="text-sm text-muted-foreground">{running ? "Agents are reading the document…" : "No result."}</p>
            )}
          </section>

          <section aria-label="Findings" className="rounded-lg border p-4 lg:max-h-[75vh] lg:overflow-y-auto">
            {result ? (
              <FindingsList
                result={result}
                decisions={decisions}
                onDecide={decide}
                onAcceptAll={acceptAll}
                scoreNow={scoreNow}
                active={active}
                idFor={idFor}
                onSelect={selectFromFindings}
                tab={tab}
                onTab={setTab}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Findings appear when all agents are done.</p>
            )}
          </section>

          <section aria-label="Agent trace" className="rounded-lg border p-4">
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Agent trace</h2>
            <AgentTrace trace={trace} />
          </section>
        </div>
      )}

      {result && (
        <AskPanel
          key={analyzed.run} // a new analysis starts a fresh conversation
          text={analyzed.text}
          knowledgeBase={knowledgeBase}
          onCiteBlock={(id) => scrollTo(idFor(`b-${id}`))}
        />
      )}
    </div>
  );
}
