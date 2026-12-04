// Runs the pipeline on the demo example (app/example.ts) and saves the result + trace to data/example-result.json,
// which "Load example" shows instantly. Refuses to save a run where an agent failed.
// Usage: npm run save-example
import { readFile, writeFile } from "node:fs/promises";
import { runPipeline, type AgentName, type ProgressEvent } from "../lib/orchestrator.ts";
import { formatUsage } from "../lib/usage.ts";
import { EXAMPLE_FILE, EXHIBIT_FIELDS } from "../app/example.ts";

process.on("unhandledRejection", (e) => console.error(`(ignored late SDK error: ${e instanceof Error ? e.message : String(e)})`));

const trace: Partial<Record<AgentName, ProgressEvent>> = {};
const result = await runPipeline(await readFile(EXAMPLE_FILE, "utf8"), (e) => {
  trace[e.agent] = e;
}, { fields: EXHIBIT_FIELDS }); // the same fields as the demo page
console.log(`providers: ${formatUsage(result.usage)}`);
if (result.failedAgents.length) {
  console.error(`Not saved: ${result.failedAgents.join(", ")} failed. Try again later.`);
  process.exit(1);
}
await writeFile("data/example-result.json", JSON.stringify({ source: EXAMPLE_FILE, savedAt: new Date().toISOString(), result, trace }, null, 1) + "\n");
console.log("Saved data/example-result.json");
