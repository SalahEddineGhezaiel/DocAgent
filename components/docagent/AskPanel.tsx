import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import type { AskResult } from "@/lib/ask";
import { NOT_FOUND, type AskRequest } from "@/lib/schemas";
import { Button } from "@/components/ui/button";
import { accentButton, tint } from "./theme";

type Exchange = { question: string; result?: AskResult; error?: string };

type Props = {
  text: string; // the analyzed text: block ids in answers match the document view
  knowledgeBase?: AskRequest["knowledgeBase"];
  onCiteBlock: (blockId: string) => void;
};

export function AskPanel({ text, knowledgeBase, onCiteBlock }: Props) {
  const [question, setQuestion] = useState("");
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    setQuestion("");
    setExchanges((xs) => [{ question: q }, ...xs]);
    let update: Exchange;
    try {
      const body: AskRequest = { question: q, text, knowledgeBase };
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
      update = { question: q, result: json as AskResult };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast.error("Question failed", { description: message });
      update = { question: q, error: message };
    }
    setExchanges((xs) => [update, ...xs.slice(1)]);
    setBusy(false);
  }

  return (
    <section aria-label="Ask the document" className="space-y-3 rounded-lg border p-4">
      <h2 className="text-sm font-semibold text-muted-foreground">Ask the document</h2>
      <form onSubmit={submit} className="flex gap-2">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask a question about the document…"
          aria-label="Question"
          maxLength={2000}
          className="h-8 min-w-0 flex-1 rounded-lg border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <Button type="submit" disabled={busy || !question.trim()} style={accentButton}>
          Ask
        </Button>
      </form>

      <ol className="space-y-3" aria-live="polite">
        {exchanges.map((x, i) => (
          <li key={exchanges.length - i} className="space-y-1.5 text-sm">
            <p className="font-medium">{x.question}</p>
            {!x.result && !x.error ? (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Searching the document…
              </p>
            ) : x.error ? (
              <p className="text-destructive">{x.error}</p>
            ) : !x.result!.found ? (
              <p className="text-muted-foreground">{NOT_FOUND}</p>
            ) : (
              <p>
                {x.result!.sentences.map((s, j) => (
                  <span key={j}>
                    {s.text}{" "}
                    {s.citations.map((id) => {
                      const source = x.result!.sources.find((src) => src.id === id);
                      const isKb = id.startsWith("kb:");
                      return (
                        <button
                          key={id}
                          type="button"
                          title={source?.text}
                          onClick={() => !isKb && onCiteBlock(id)}
                          className={`mr-1 rounded px-1 font-mono text-xs ${isKb ? "cursor-help" : "cursor-pointer"}`}
                          style={{ backgroundColor: tint(isKb ? "kb_conflict" : "accent", 15) }}
                        >
                          [{id}]
                        </button>
                      );
                    })}
                  </span>
                ))}
              </p>
            )}
            {x.result && (
              <p className="text-xs text-muted-foreground">
                {[...x.result.notes, x.result.models.filter((m) => !m.error).map((m) => `${m.step}: ${m.model}`).join(", ")]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
