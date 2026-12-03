// Runs the pipeline on the festival fixture and saves the result + trace to data/example-result.json,
// which "Load example" shows instantly. Refuses to save a run where an agent failed.
// Usage: npm run save-example
import { readFile, writeFile } from "node:fs/promises";
import { runPipeline, type AgentName, type ProgressEvent } from "../lib/orchestrator.ts";
import { formatUsage } from "../lib/usage.ts";

process.on("unhandledRejection", (e) => console.error(`(ignored late SDK error: ${e instanceof Error ? e.message : String(e)})`));

const trace: Partial<Record<AgentName, ProgressEvent>> = {};
const result = await runPipeline(await readFile("fixtures/doc-festival.md", "utf8"), (e) => {
  trace[e.agent] = e;
});
console.log(`providers: ${formatUsage(result.usage)}`);
if (result.failedAgents.length) {
  console.error(`Not saved: ${result.failedAgents.join(", ")} failed. Try again later.`);
  process.exit(1);
}
await writeFile("data/example-result.json", JSON.stringify({ savedAt: new Date().toISOString(), result, trace }, null, 1) + "\n");
console.log("Saved data/example-result.json");
