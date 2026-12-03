# DocAgent

Give it a document (paste or upload); AI agents return:

- **Improvements**: spelling, grammar, clarity and simplification edits you accept or reject one by one
- **Consistency report**: internal contradictions and missing information
- **Structured data**: key fields extracted as JSON and shown as a table
- **Summary** and a quality score, plus a live trace of the agents at work

Stack: Next.js (App Router), TypeScript, Tailwind, shadcn/ui, Vercel AI SDK with Gemini and Groq, zod. The full spec is in [CLAUDE.md](CLAUDE.md).

## Run locally

```bash
npm install
cp .env.local.example .env.local   # then fill in GEMINI_API_KEY and GROQ_API_KEY (ZAI_API_KEY optional: Z.ai GLM goes first in every chain)
npm run dev                        # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` | Demo app with "Load example" |
| `npm run pipeline -- [file.md]` | Runs the agents on a file (default: the festival fixture) and prints every result |
| `npm run build-kb` | Rebuilds `data/kb-index.json` from `knowledge/*.md` (run after editing the knowledge base; commit the result) |
| `npm run eval` | Runs the pipeline on every `fixtures/*.md`, one at a time, and grades it against its `*.expected.md` answer key (sections "Expected findings", "Must NOT flag" and "Ask questions", graded by an LLM judge): found / missed / false positives, precision, recall, Ask accuracy. `npm run eval -- <name>` runs only matching fixtures |
| `npm test` | Tests for the code-only logic (no API calls) |
| `GET /api/health` | `{ ok, keys: { gemini, groq, zai } }`: whether each API key is set (no AI calls; `ok` needs Gemini and Groq) |
| `npm run build` | Production build |

## How to integrate

DocAgent is one API route plus one React component. The component talks only to `POST /api/analyze`.

### 1. Copy the files

Copy these into your Next.js (App Router) app, keeping the paths:

- `app/api/analyze/route.ts` and `app/api/ask/route.ts`
- `lib/` (agents, orchestrator, ask, schemas, models, ingest, score, rag)
- `data/kb-index.json` (your knowledge base: put your reference `.md` files in `knowledge/` and run `npm run build-kb`, or ship an empty `[]` to skip the check)
- `components/docagent/` and the shadcn components it uses: `components/ui/{button,badge,tabs,textarea}.tsx`

Install the dependencies: `ai @ai-sdk/google @ai-sdk/groq @ai-sdk/openai-compatible @huggingface/transformers zod sonner lucide-react` (and copy the `serverExternalPackages` / `outputFileTracing*` settings from `next.config.ts`), plus shadcn/ui and Tailwind. Copy `"allowImportingTsExtensions": true` into your `tsconfig.json` too, because `lib/` imports use `.ts` extensions. Set `GEMINI_API_KEY` and `GROQ_API_KEY` (and optionally `ZAI_API_KEY`) as server environment variables; they are never sent to the browser.

### 2. Use the component

```tsx
import { DocAgent } from "@/components/docagent";

export default function Page() {
  return (
    <DocAgent
      language="en"                                  // explanations in English, whatever the doc language
      fields={["client", "amount_eur", "due_date"]}  // omit to auto-detect from the document type
      knowledgeBase={[{ name: "policy", text: policyMarkdown }]}
      theme={{ accent: "#0f766e", contradiction: "#b91c1c" }}
      examples={[{ label: "Sample invoice", text: sampleText }]}
    />
  );
}
```

| Prop | Type | Default | Meaning |
|---|---|---|---|
| `knowledgeBase` | `{ name: string; text: string }[]` | none | Extra reference documents (Markdown) to check against, embedded per request on top of the prebuilt index. Conflicts cite them as `name#n`. |
| `fields` | `string[]` | auto | Structured-data keys to extract, in this order. Empty or missing: chosen from the detected document type. |
| `language` | `string` | document's language | Language of reasons, issue descriptions and the summary. Edit suggestions always stay in the document's language. |
| `theme` | `Partial<Record<"accent" \| kind, string>>` | built-in palette | Any CSS colors. Kinds: `spelling`, `grammar`, `clarity`, `simplify`, `contradiction`, `missing`, `kb_conflict`. |
| `examples` | `{ label: string; text: string; saved?: { result, trace } }[]` | `[]` | Shown as "Load example" buttons. With `saved` (from `npm run save-example`), the example is shown instantly, with a "Re-run live" button. |
| `className` | `string` | none | Extra classes on the root element. |

### 3. Or call the API directly

`POST /api/analyze` with `Content-Type: application/json`:

```jsonc
{
  "text": "# My document\n\nMarkdown or plain text…", // required, 1 to 200 000 characters
  "language": "en",                                 // optional
  "fields": ["client", "amount_eur"],               // optional, at most 50
  "knowledgeBase": [{ "name": "policy", "text": "…" }] // optional, at most 20
}
```

An invalid body gets `400 { "error": "Invalid request: …" }`.

Otherwise the response is a stream of **NDJSON** (`application/x-ndjson`): one JSON object per line.

```jsonc
{"type":"progress","agent":"analyst","status":"running"}
{"type":"progress","agent":"analyst","status":"done","ms":1560,"count":7,
 "models":[{"step":"analysis","model":"openai/gpt-oss-20b","ms":1558}]}
{"type":"progress","agent":"consistency","status":"running",
 "models":[{"step":"missing","model":"openai/gpt-oss-120b","ms":26346,"error":"Rate limit reached…"},
           {"step":"missing","model":"gemini-3.1-flash-lite","ms":15356}]}   // fallback after a failed attempt
{"type":"progress","agent":"editor","status":"failed","ms":60152,"error":"…"}
…
{"type":"result","result":{ … }}   // last line on success
{"type":"error","error":"…"}        // last line if the whole run failed (empty document, Analyst failed)
```

`agent` is one of `analyst`, `editor`, `consistency`, `structurer`, `reporter`. `notes` carries decisions worth showing, e.g. `"Knowledge base not applicable to this document (…)"` when the reference documents are about another subject and the knowledge-base check is skipped. `models` lists every model attempt per step: when a call times out, is rate-limited or returns invalid JSON, the next model in the routing table (`lib/models.ts`) is tried. The `result` object:

```ts
type AnalyzeResult = {
  blocks: { id: string; type: "heading" | "paragraph" | "list_item"; text: string }[]; // ids b1, b2, …
  analysis: { docType: "meeting_report" | "form" | "article" | "report" | "letter" | "product_sheet" | "procedure" | "other";
              language: string; audience: string; readingLevel: string;
              topics: string[]; sections: { title: string; blockIds: string[] }[] };
  edits: { blockId: string; kind: "spelling" | "grammar" | "clarity" | "simplify";
           original: string;   // exact substring of the block's text
           suggestion: string; reason: string }[] | null;            // null = Editor failed
  issues: { kind: "contradiction" | "missing" | "kb_conflict"; severity: "low" | "medium" | "high";
            description: string; blockIds: string[]; evidence: string[]; kbSources: string[] }[] | null;
  structured: { schemaName: string; fields: Record<string, string | number | string[] | null> } | null;
  report: { tldr: string; summary: string; keyPoints: string[] } | null;
  score: { status: "complete"; before: number; afterEdits: number }   // 0–100
       | { status: "incomplete"; failedAgents: string[] };              // a check failed: no number
  failedAgents: string[];
};
```

The TypeScript types live in `lib/orchestrator.ts` (`AnalyzeResult`, `StreamMessage`) and `lib/schemas.ts` (`AnalyzeRequest`). Reading the stream in the browser:

```ts
const res = await fetch("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
let buffer = "";
for (;;) {
  const { value, done } = await reader.read();
  if (done) break;
  const lines = (buffer += value).split("\n");
  buffer = lines.pop()!;                       // keep a partial last line for the next chunk
  for (const line of lines) if (line) onMessage(JSON.parse(line));
}
```

A full run takes about 5–20 s on the free tiers. On Vercel the route allows up to 300 s (`maxDuration`).

### 4. Ask the document

The component shows an "Ask the document" panel once a document is analyzed. It calls `POST /api/ask`:

```jsonc
{
  "question": "Quelle est la date limite d'inscription ?", // 1 to 2 000 characters
  "text": "…",                                             // the same text sent to /api/analyze, so block ids match
  "knowledgeBase": [{ "name": "policy", "text": "…" }]    // optional, as for /api/analyze
}
```

Response (JSON, `400` for an invalid body, `502` when every model failed):

```ts
type AskResult = {
  found: boolean;                                       // false: "Not found in the document or knowledge base."
  sentences: { text: string; citations: string[] }[];  // every sentence cites "b4" (block) or "kb:source#n"
  sources: { id: string; kind: "block" | "kb"; text: string }[]; // the cited excerpts
  notes: string[];   // e.g. "Knowledge base not applicable to this document (…)"
  models: { step: string; model: string; ms: number; error?: string }[];
};
```

How answers stay grounded: the document's blocks are embedded per document (cached in memory) and searched together with the knowledge base. Knowledge-base sources pass the same relevance gate as the consistency check, so rules about another subject are never used. If no excerpt is similar enough, the answer is "not found" without calling the LLM. Otherwise the model must cite an excerpt for every sentence, and code drops any sentence whose citations weren't in the excerpts it was given. An answer with no grounded sentence becomes "not found".
