# DocAgent — Project Spec

> Put this file at the root of the repo. Coding agents (Claude Code, Cursor…) read it as the project brief.

## Goal
A web app where a user gives a document (paste text or upload .md/.txt/.pdf/.docx) and gets back:
1. **Analysis** — doc type, language, audience, sections
2. **Improvements** — spelling/grammar fixes and simplified rewrites, accept/reject each
3. **Consistency report** — internal contradictions, missing info, and conflicts with reference documents (RAG)
4. **Structured data** — key information extracted as JSON + shown as a table
5. **Summary & export** — short summary, export to Markdown / JSON / PDF
6. **Ask the document** — Q&A chat over the document + knowledge base, with citations (RAG)

It must be a reusable feature: one API (`POST /api/analyze`) + one React component (`<DocAgent />`) that can be dropped into another app.

## Stack (do not change without asking)
- Next.js (App Router) + TypeScript (strict) + Tailwind + shadcn/ui
- Vercel AI SDK (`ai`) with providers `@ai-sdk/google` (Gemini) and `@ai-sdk/groq`
- `zod` for every LLM output (`generateObject` / `streamObject`)
- Embeddings: Gemini embedding model via `embed` / `embedMany`; similarity via `cosineSimilarity` from `ai`
- No LangChain, no LlamaIndex, no external vector DB for now
- PDF: `pdfjs-dist` (or `unpdf`), DOCX: `mammoth`
- Deploy: Vercel. API keys only in `.env.local` / Vercel env vars, never sent to the browser.

## Folder structure
```
app/
  page.tsx                  # demo page using <DocAgent />
  api/analyze/route.ts      # runs the pipeline, streams progress events
  api/ask/route.ts          # Q&A over doc + knowledge base
components/docagent/        # DocAgent UI (DocumentView, FindingsList, AgentTrace, StructuredTable, ExportBar, AskPanel)
lib/
  models.ts                 # model routing table + fallback logic
  ingest.ts                 # file -> markdown -> blocks
  rag/chunk.ts              # chunking
  rag/store.ts              # in-memory vector store (load kb-index.json, search)
  agents/analyst.ts
  agents/editor.ts
  agents/consistency.ts
  agents/structurer.ts
  agents/verifier.ts
  agents/reporter.ts
  orchestrator.ts
  schemas.ts                # all zod schemas
knowledge/                  # reference docs (.md) = the RAG knowledge base
scripts/build-kb.ts         # chunks + embeds knowledge/ -> data/kb-index.json
data/kb-index.json          # generated, committed
fixtures/                   # test documents with planted errors
```

## Core idea: blocks with IDs
`ingest.ts` converts any input to Markdown, then splits it into blocks (paragraphs / list items / headings), each with an id: `b1, b2, …`.
Every agent receives the blocks as `[b1] text…` and every finding MUST reference `blockId`s. The UI uses these ids to highlight text.

## Pipeline (orchestrator.ts)
```
ingest → Analyst
      → in parallel: Editor | Consistency (with RAG) | Structurer
      → Verifier (removes weak / unsupported findings)
      → Reporter (summary + quality score)
```
- Use `Promise.allSettled` for the parallel step: one agent failing must not crash the run; show it as failed in the trace.
- Stream progress events to the UI (`{agent, status: "running"|"done"|"failed", ms, count}`) so the user sees the agents working.
- Set `export const maxDuration` on the route high enough for the pipeline.

## Agents (each = one function, one prompt, one zod schema)
- **Analyst** → `{ docType, language, audience, sections: [{title, blockIds}], readingLevel, topics[] }`
- **Editor** → `{ edits: [{ blockId, kind: "spelling"|"grammar"|"clarity"|"simplify", original, suggestion, reason }] }`
  - `original` must be an exact substring of the block (validate in code; drop edits that fail).
- **Consistency** → `{ issues: [{ kind: "contradiction"|"missing"|"kb_conflict", severity: "low"|"medium"|"high", description, blockIds[], evidence[], kbSources[] }] }`
  - Step 1: extract facts `{ entity, attribute, value, blockId }` with the LLM.
  - Step 2: group facts by entity+attribute **in code**; differing values = contradiction (no LLM needed).
  - Step 3: missing info = compare against a checklist of expected fields for the detected `docType` (LLM proposes the checklist if unknown).
  - Step 4 (RAG): for each fact, retrieve top-3 knowledge-base chunks; LLM judges whether the fact conflicts; cite chunk ids in `kbSources`.
- **Structurer** → `{ schemaName, fields: Record<string, string|number|string[]|null> }` — fields chosen from the docType.
- **Verifier** → receives all findings + the blocks (+ kb chunks); returns ids of findings to keep with a `confidence` 0–1. Drop below 0.6. Ideally run it on a *different model* than the one that produced the findings.
- **Reporter** → `{ tldr, summary, keyPoints[] }` + a quality score computed **in code**: start at 100, subtract weighted issues/edits (high=10, medium=5, low=2), floor 0. Show score before and after accepting edits.

## RAG
Two uses:
1. **Knowledge base check** (Consistency step 4): documents in `knowledge/` are chunked (~500 tokens, 50 overlap, split on headings/paragraphs first), embedded once by `scripts/build-kb.ts`, saved to `data/kb-index.json` (`{id, source, text, embedding}[]`). At runtime `store.ts` loads the JSON and does cosine-similarity top-k search in memory.
2. **Ask the document** (`/api/ask`): the uploaded document's blocks are embedded on the fly (per request), merged with the KB index, top-k retrieved, answer generated **with citations** (`[b4]`, `[kb:reglement#2]`). If nothing relevant is retrieved, answer "not found in the document or knowledge base".
- Users can also upload extra reference docs in the UI → embedded on the fly for that session.

## Model routing (lib/models.ts)
A table maps each agent to an ordered list of models (first = preferred, others = fallback on error / rate limit):
```ts
analyst:     [groqFast, geminiFlash]
editor:      [geminiFlash, groqFast]
consistency: [geminiFlash, groqBig]
structurer:  [geminiFlash, groqFast]
verifier:    [groqBig, geminiFlash]     // different family from consistency
reporter:    [groqFast, geminiFlash]
embeddings:  [geminiEmbedding]
```
- Model ids live ONLY in this file (check current free model names in each provider console).
- `callWithFallback(agentName, fn)` tries each model in order, logs which one answered; the trace shows the model used per agent.
- If a model doesn't support structured output well, fall back to the next.

## UI
Three columns on desktop (stacked on mobile):
- **Document**: blocks rendered, highlighted by finding (color per kind), click → scrolls to the finding
- **Findings**: tabs Improvements / Consistency / Structured data / Summary; accept/reject per edit; "Accept all"
- **Agent trace**: live list of agents, status, duration, model used, number of findings
Plus: upload zone, "Load example" button (loads a fixture), export bar, Ask panel.

## Export
- Markdown report (corrected text + issues + summary + structured data)
- JSON (full result)
- PDF via print stylesheet (`window.print()` on a report view)
- Bonus: DOCX via `docx` package

## Rules for the coding agent
- Work in small steps; after each step the app must build (`npm run build`) and run.
- Every LLM output goes through a zod schema. Never parse free text with regex.
- Never put API keys in client code.
- Keep prompts in the agent files as constants, in English, and tell the model to answer in the document's language.
- Do not add libraries not listed above without asking.
- Handle errors visibly (toast + trace), never silent failures.

## Build phases & acceptance tests
1. **Setup**: app runs, `/api/hello` calls Gemini and Groq and returns both answers.
2. **Pipeline v1**: paste `fixtures/doc-festival.md` → Analyst + Editor + Consistency (no RAG) + Structurer + Reporter return valid JSON. Must catch: the spelling errors, the budget contradiction (1 200 € vs 1 500 €), the missing event date.
3. **UI**: highlights, accept/reject, trace with timings.
4. **RAG**: `npm run build-kb` creates `data/kb-index.json` from `knowledge/`. Consistency now also flags: deadline 20 Jan vs 15 Jan in the rules, 60 volunteers vs max 50 — with a citation to the rules chunk.
5. **Ask**: "Quelle est la date limite d'inscription ?" → answers 15 January citing the rules, and points out the document says the 20th.
6. **Routing + Verifier**: agents use the routing table; kill one key → fallback works; trace shows models.
   - The Verifier must also check the Reporter's summary claims (tldr, summary, keyPoints) against the document, not just the findings: unsupported claims are removed or the summary is regenerated. This needs a check after the Reporter runs.
   - It must drop the known false positives listed in `fixtures/doc-festival.expected.md`.
7. **Export + deploy**: exports work; deployed on Vercel with env vars.
