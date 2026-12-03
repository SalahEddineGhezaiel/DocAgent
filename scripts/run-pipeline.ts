// Usage: npm run pipeline -- [path/to/doc.md]   (defaults to fixtures/doc-festival.md)
import { readFile } from "node:fs/promises";
import { runPipeline } from "../lib/orchestrator.ts";
import { formatEmbeddingStats } from "../lib/rag/embed.ts";
import { formatUsage } from "../lib/usage.ts";
// An LLM call that times out can leave a rejected fetch inside the AI SDK that nothing awaits; the call
// itself already failed over to the next model, so log it instead of letting it end the whole run.
process.on("unhandledRejection", (e) => console.error(`(ignored late SDK error: ${e instanceof Error ? e.message : String(e)})`));

const file = process.argv[2] ?? "fixtures/doc-festival.md";
const text = await readFile(file, "utf8");
console.log(`Running pipeline on ${file}\n`);

const result = await runPipeline(text, (e) =>
  console.log(
    `[${e.status.padEnd(7)}] ${e.agent.padEnd(11)}` +
      (e.ms !== undefined ? ` ${e.ms} ms` : "") +
      (e.count !== undefined ? ` · ${e.count} found` : "") +
      (e.error ? ` · ERROR: ${e.error}` : "") +
      (e.status !== "running" && e.models
        ? e.models.map((m) => `\n            ${m.step}: ${m.model} ${m.ms} ms${m.tokens !== undefined ? ` ~${m.tokens} tok` : ""}${m.skipped ? ` SKIPPED (${m.error})` : m.error ? ` FAILED (${m.error})` : ""}`).join("")
        : "") +
      (e.status !== "running" && e.notes ? e.notes.map((n) => `\n            note: ${n}`).join("") : ""),
  ),
);

const section = (title: string, value: unknown) => console.log(`\n=== ${title} ===\n${JSON.stringify(value, null, 2)}`);
section("Blocks", result.blocks.map((b) => `[${b.id}] (${b.type}) ${b.text}`));
section("Analysis", result.analysis);
section("Edits", result.edits);
section("Issues", result.issues);
section("Structured data", result.structured);
section("Report", result.report);
section("Score", result.score);
if (result.failedAgents.length) console.log(`\nFAILED AGENTS: ${result.failedAgents.join(", ")}`);
console.log(`\n${formatEmbeddingStats()}`);
console.log(`providers: ${formatUsage(result.usage)}`);
