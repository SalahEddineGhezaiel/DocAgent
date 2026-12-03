import { Check, Circle, Loader2, X } from "lucide-react";
import type { AgentName, ProgressEvent } from "@/lib/orchestrator";
import { answeredBy, calmError, fallbackCount, formatUsage, usageByProvider } from "@/lib/usage";

const AGENTS = ["analyst", "editor", "consistency", "structurer", "verifier", "reporter"] as const satisfies readonly AgentName[];

export function AgentTrace({ trace }: { trace: Partial<Record<AgentName, ProgressEvent>> }) {
  return (
    <>
      <ol className="space-y-2 text-sm" aria-live="polite">
        {AGENTS.map((agent) => {
          const e = trace[agent];
          const models = e?.models ?? [];
          const fallbacks = fallbackCount(models);
          return (
            <li key={agent} className="rounded-md border p-2">
              <div className="flex items-center gap-2">
                {!e ? (
                  <Circle className="size-4 text-muted-foreground" aria-label="waiting" />
                ) : e.status === "running" ? (
                  <Loader2 className="size-4 animate-spin" style={{ color: "var(--da-accent)" }} aria-label="running" />
                ) : e.status === "done" ? (
                  <Check className="size-4 text-green-600" aria-label="done" />
                ) : (
                  <X className="size-4 text-destructive" aria-label="failed" />
                )}
                <span className="font-medium capitalize">{agent}</span>
                <span className="ml-auto tabular-nums text-muted-foreground">
                  {e?.ms !== undefined ? `${(e.ms / 1000).toFixed(1)} s` : e ? "…" : ""}
                </span>
              </div>
              {e && e.status !== "running" && (
                <p className="ml-6 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                  {e.status === "done" && e.count !== undefined && agent !== "reporter" && (
                    <span>
                      {e.count} {agent === "verifier" ? "removed" : "found"} ·
                    </span>
                  )}
                  {answeredBy(models).length > 0 && <span className="font-mono">{answeredBy(models).join(", ")}</span>}
                  {fallbacks > 0 && (
                    <span className="rounded bg-muted px-1.5" title="Models that failed or were skipped before one answered">
                      {fallbacks} fallback{fallbacks === 1 ? "" : "s"}
                    </span>
                  )}
                </p>
              )}
              {e?.status === "failed" && <p className="ml-6 text-xs text-muted-foreground">{calmError(models)}</p>}
              {e?.notes?.map((n, i) => (
                <p key={i} className="ml-6 mt-1 text-xs italic text-muted-foreground">
                  {n}
                </p>
              ))}
              {models.length > 0 && (
                <details className="ml-6 mt-1 text-xs text-muted-foreground">
                  <summary className="cursor-pointer select-none">details</summary>
                  <ul className="mt-1 space-y-0.5">
                    {models.map((m, i) => (
                      <li key={i} className={m.skipped ? "italic" : m.error ? "text-destructive" : undefined}>
                        {m.step}: <span className="font-mono">{m.model}</span> · {(m.ms / 1000).toFixed(1)} s
                        {m.tokens !== undefined && ` · ~${(m.tokens / 1000).toFixed(1)}k tok`}
                        {m.error && <span className="block break-words">{m.error.slice(0, 200)}</span>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ol>
      {Object.keys(trace).length > 0 && (
        <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
          Providers: {formatUsage(usageByProvider(Object.values(trace).flatMap((e) => e?.models ?? [])))}
        </p>
      )}
    </>
  );
}
