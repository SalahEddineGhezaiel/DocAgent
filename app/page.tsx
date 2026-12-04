import { readFile } from "node:fs/promises";
import path from "node:path";
import { DocAgent, type SavedRun } from "@/components/docagent";
// A saved full run of the example (npm run save-example): "Load example" shows it without calling any model.
import savedExample from "@/data/example-result.json";
import { EXAMPLE_FILE, EXAMPLE_LABEL, EXHIBIT_FIELDS } from "./example";

// cacheComponents is on: a cached read lets the page prerender at build time.
async function loadExample() {
  "use cache";
  return readFile(path.join(process.cwd(), EXAMPLE_FILE), "utf8");
}

// Demo page: the only place that knows about the museum example. <DocAgent /> itself is generic.
export default async function Home() {
  const example = await loadExample();
  // Only a run saved from this example file is shown instantly; otherwise "Load example" just fills the text.
  const saved = (savedExample as { source?: string }).source === EXAMPLE_FILE ? (savedExample as unknown as SavedRun) : undefined;
  return (
    <main className="mx-auto w-full max-w-7xl space-y-4 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-semibold">Museum of Human Achievements 2006–2046 · Exhibit card checker</h1>
        <p className="text-sm text-muted-foreground">
          Paste or upload an exhibit card. AI agents check its wording, its facts against the museum catalogue and
          style guide, and its key data, so every visitor gets a clear and accurate card.
        </p>
      </header>
      <DocAgent
        fields={EXHIBIT_FIELDS}
        examples={[{ label: EXAMPLE_LABEL, text: example, saved }]}
      />
    </main>
  );
}
