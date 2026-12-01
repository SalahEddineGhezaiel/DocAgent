import { readFile } from "node:fs/promises";
import path from "node:path";
import { DocAgent } from "@/components/docagent";

// cacheComponents is on: a cached read lets the page prerender at build time.
async function loadExample() {
  "use cache";
  return readFile(path.join(process.cwd(), "fixtures/doc-festival.md"), "utf8");
}

// Demo page: the only place that knows about the festival fixture. <DocAgent /> itself is generic.
export default async function Home() {
  const example = await loadExample();
  return (
    <main className="mx-auto w-full max-w-7xl space-y-4 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-semibold">DocAgent</h1>
        <p className="text-sm text-muted-foreground">
          Paste or upload a document: AI agents check its wording, consistency and key data.
        </p>
      </header>
      <DocAgent examples={[{ label: "Festival meeting notes", text: example }]} />
    </main>
  );
}
