// Code-only parts of the pipeline (no LLM calls). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ingest } from "../lib/ingest.ts";
import {
  applyCanonicalNames,
  dropMissingCoveredByContradictions,
  findContradictions,
  toKbIssues,
  toMissingItems,
} from "../lib/agents/consistency.ts";
import { parseAskQuestions, scoreEval } from "../lib/eval.ts";
import { toAskResult } from "../lib/ask.ts";
import { applyVerdicts } from "../lib/agents/verifier.ts";
import { keywordSearch } from "../lib/rag/bm25.ts";

test("keywordSearch ranks by shared terms (accents and case ignored) and leaves out chunks with none", () => {
  const chunk = (id: string, text: string) => ({ id, source: "document", text, embedding: [] });
  const chunks = [
    chunk("b1", "Le festival aura lieu à la salle des fêtes."),
    chunk("b2", "Les associations peuvent s'inscrire jusqu'au 20 janvier 2027."),
    chunk("b3", "Youssef s'occupe des affiches et des réseaux sociaux."),
  ];
  const hits = keywordSearch(chunks, "Quelle est la date limite pour S'INSCRIRE en janvier ?", 5);
  assert.equal(hits[0].id, "b2");
  assert.deepEqual(keywordSearch(chunks, "Qui s'occupe des AFFICHES ?", 1).map((h) => h.id), ["b3"]);
  assert.deepEqual(keywordSearch(chunks, "prix billets", 5), []);
});
import { MODELS, providerOf, verifierModels } from "../lib/models.ts";
import { answeredBy, calmError, fallbackCount, formatUsage, usageByProvider } from "../lib/usage.ts";

test("applyVerdicts: drops rejected/low-confidence findings; never a contradiction; 'missing' only with a real quote", () => {
  const blocks = [{ id: "b1", type: "paragraph" as const, text: "La réunion a eu lieu le 9 décembre 2026." }];
  const edit = (original: string) => ({ blockId: "b1", kind: "clarity" as const, original, suggestion: "x", reason: "r" });
  const issue = (kind: "contradiction" | "missing" | "kb_conflict", description: string) =>
    ({ kind, severity: "high" as const, description, blockIds: ["b1"], evidence: [], kbSources: [] });
  const v = (id: string, keep: boolean, confidence: number, quote = "") => ({ id, keep, confidence, reason: `why ${id}`, quote });
  const out = applyVerdicts(
    [edit("kept"), edit("meaning change"), edit("no verdict")],
    [
      issue("contradiction", "budget 1 200 ≠ 1 500"),
      issue("missing", "meeting date"),
      issue("missing", "not required"),
      issue("missing", "bad quote"),
      issue("kb_conflict", "weak"),
      issue("kb_conflict", "fine"),
    ],
    [
      v("e0", true, 0.9),
      v("e1", false, 0.95),
      v("i0", false, 0.99), // the reviewer rejects the contradiction: the code guard keeps it
      v("i1", false, 0.9, "le 9 décembre 2026"), // present, with a quote that is in the document: dropped
      v("i2", false, 0.9), // "not required", no quote: kept
      v("i3", false, 0.9, "le 10 décembre"), // quote not in the document: kept
      v("i4", true, 0.4), // kept but below 0.6: dropped
      v("i5", true, 1.7), // out-of-range confidence is clamped, still kept
    ],
    blocks,
  );
  assert.deepEqual(out.edits.map((e) => e.original), ["kept", "no verdict"]);
  assert.deepEqual(out.issues.map((i) => i.description), ["budget 1 200 ≠ 1 500", "not required", "bad quote", "fine"]);
  assert.deepEqual(out.removed.map((r) => [r.kind, r.reason]), [
    ["edit", "why e1"],
    ["issue", 'why i1 Present: "le 9 décembre 2026"'],
    ["issue", "why i4"],
  ]);
});

test("calm trace: answering models, fallback count, and one plain line instead of raw API errors", () => {
  const use = (model: string, error?: string, skipped?: boolean) => ({ step: "s", model, provider: "groq" as const, ms: 1, error, skipped });
  const uses = [use("glm-4.5-flash", "429 Rate limit reached for requests"), use("glm-4.5-flash", "skipped: unavailable until 22:17 UTC", true), use("openai/gpt-oss-20b")];
  assert.deepEqual(answeredBy(uses), ["gpt-oss-20b"]);
  assert.equal(fallbackCount(uses), 2);
  assert.match(calmError([use("a", "429 Rate limit"), use("b", "503 high demand"), use("c", "skipped: unavailable until 10:00 UTC", true)]), /busy or out of their free quota/);
  assert.match(calmError([use("a", "The operation was aborted due to timeout")]), /took too long/);
  assert.match(calmError([use("a", "401 Invalid API Key"), use("b", "No object generated")]), /API key/);
  assert.match(calmError([use("a", "No object generated: response did not match schema.")]), /could not be completed/);
});

test("verifierModels puts the producer's provider last, so findings are judged by another provider", () => {
  for (const producer of ["groq", "gemini", "zai"] as const) {
    const chain = verifierModels(producer);
    assert.equal(chain.length, MODELS.verifier.length);
    const firstSame = chain.findIndex((m) => providerOf(m) === producer);
    assert.ok(firstSame === -1 || chain.slice(firstSame).every((m) => providerOf(m) === producer));
    assert.notEqual(providerOf(chain[0]), producer);
  }
});

test("providerOf reads the SDK provider id; usageByProvider sums calls, failures and tokens", () => {
  const m = (provider: string) => ({ provider, modelId: "x" }) as unknown as LanguageModel;
  assert.equal(providerOf(m("google.generative-ai")), "gemini");
  assert.equal(providerOf(m("groq.chat")), "groq");
  assert.equal(providerOf(m("zai.chat")), "zai");
  const use = (provider: "groq" | "gemini" | "zai", tokens: number, error?: string) =>
    ({ step: "s", model: "m", provider, ms: 1, tokens, error });
  const usage = usageByProvider([use("groq", 1000), use("groq", 500, "429"), use("gemini", 2000, "503"), use("zai", 300)]);
  assert.deepEqual(usage, {
    groq: { calls: 2, failed: 1, skipped: 0, tokens: 1500 },
    gemini: { calls: 1, failed: 1, skipped: 0, tokens: 2000 },
    zai: { calls: 1, failed: 0, skipped: 0, tokens: 300 },
  });
  assert.equal(formatUsage(usage), "groq 2 calls (1 failed) ~1.5k tok · gemini 1 call (1 failed) ~2.0k tok · zai 1 call ~0.3k tok");
});
import { embedWithCache, embeddingStats, resetEmbeddingStats } from "../lib/rag/embed.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

test("embedWithCache embeds only uncached texts, once each, and reuses the disk cache", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "embed-cache-"));
  const sent: string[][] = [];
  const fake = async (texts: string[]) => (sent.push(texts), texts.map((t) => [t.length, 1]));
  const unique = `test-${Date.now()}-`; // texts no earlier test run has cached in memory
  try {
    resetEmbeddingStats();
    const first = await embedWithCache([`${unique}a`, `${unique}bb`, `${unique}a`], "RETRIEVAL_DOCUMENT", fake, dir);
    assert.deepEqual(sent, [[`${unique}a`, `${unique}bb`]]); // one batched call, duplicate sent once
    assert.deepEqual(first[0], first[2]);
    await embedWithCache([`${unique}bb`, `${unique}ccc`], "RETRIEVAL_DOCUMENT", fake, dir);
    assert.deepEqual(sent[1], [`${unique}ccc`]); // only the new text
    await embedWithCache([`${unique}ccc`], "RETRIEVAL_QUERY", fake, dir);
    assert.deepEqual(sent[2], [`${unique}ccc`]); // another task type is another embedding
    assert.deepEqual(embeddingStats, { texts: 4, calls: 3, cacheHits: 1 }); // only "bb" came from the cache
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("toAskResult keeps only cited sentences; an answer with no valid citation is 'not found'", () => {
  const hit = (id: string, source: string, text: string) => ({ id, source, text, embedding: [], score: 0.8 });
  const context = [hit("b6", "document", "jusqu'au 20 janvier"), hit("reglement#1", "reglement", "Title > Art. 1\n\n15 janvier")];
  const r = toAskResult(
    {
      found: true,
      sentences: [
        { text: "Le document dit le 20 janvier.", citations: ["b6", "b6"] },
        { text: "Le règlement dit le 15 janvier.", citations: ["kb:reglement#1"] },
        { text: "Les inscriptions coûtent 10 €.", citations: ["b99"] }, // cites nothing that was retrieved: dropped
        { text: "Sans source.", citations: [] }, // dropped
      ],
    },
    context,
  );
  assert.equal(r.found, true);
  assert.deepEqual(r.sentences.map((s) => s.citations), [["b6"], ["kb:reglement#1"]]);
  assert.deepEqual(r.sources.map((s) => [s.id, s.kind]), [["b6", "block"], ["kb:reglement#1", "kb"]]);

  assert.equal(toAskResult({ found: true, sentences: [{ text: "Inventé.", citations: ["b42"] }] }, context).found, false);
  assert.equal(toAskResult({ found: false, sentences: [{ text: "x", citations: ["b6"] }] }, context).found, false);
});

test("parseAskQuestions reads the answer key's Ask table", () => {
  const cases = parseAskQuestions(readFileSync("fixtures/doc-festival.expected.md", "utf8"));
  assert.equal(cases.length, 3);
  assert.deepEqual(cases[1], { question: "Qui s'occupe des affiches ?", expected: "Youssef [block]" });
  assert.equal(cases[2].expected, "not found");
  assert.deepEqual(parseAskQuestions("# no ask section"), []);
});
import { sourcesAboveThreshold } from "../lib/rag/gate.ts";

test("sourcesAboveThreshold keeps the best score per source and the sources that reach the threshold", () => {
  const hit = (source: string, score: number) => ({ id: `${source}#1`, source, text: "", embedding: [], score });
  const { best, candidates } = sourcesAboveThreshold([[hit("rules", 0.55), hit("faq", 0.4)], [hit("rules", 0.72)]], 0.6);
  assert.deepEqual([...best], [["rules", 0.72], ["faq", 0.4]]);
  assert.deepEqual(candidates, ["rules"]);
  assert.deepEqual(sourcesAboveThreshold([[hit("rules", 0.5)]], 0.6).candidates, []);
});

test("scoreEval counts found/missed/false positives, ignores made-up ids, forbidden findings never match", () => {
  const score = scoreEval(
    {
      expected: [
        { item: "spelling accueilera", foundBy: ["e0", "e9"] }, // e9 does not exist
        { item: "budget contradiction", foundBy: ["i0"] },
        { item: "festival date missing", foundBy: [] },
        { item: "deadline vs rules", foundBy: ["i2"] }, // but i2 is also forbidden
      ],
      mustNot: [
        { item: "budget vs 2 000 € cap", violatedBy: ["i2"] },
        { item: "owners missing", violatedBy: [] },
      ],
    },
    ["e0", "i0", "i1", "i2"],
  );
  assert.equal(score.expected, 4);
  assert.equal(score.found, 2);
  assert.deepEqual(score.missed, ["festival date missing", "deadline vs rules"]);
  assert.deepEqual(score.falsePositives, ["i1", "i2"]);
  assert.deepEqual(score.mustNotHits, ["budget vs 2 000 € cap"]);
});
import { qualityScore } from "../lib/score.ts";
import { keepsFacts } from "../lib/agents/editor.ts";
import { applyEdits } from "../lib/apply-edits.ts";
import { chunkMarkdown } from "../lib/rag/chunk.ts";
import { hasVectors, knowledgeBaseTexts, search } from "../lib/rag/store.ts";
import {
  callWithFallback,
  generateStructured,
  reserveTokens,
  resetBreakers,
  retryDelayMs,
  retryHintMs,
  skippedUntil,
  tripBreaker,
  TPM_BUDGET,
  type ModelUse,
} from "../lib/models.ts";
import { citedExcerpt } from "../lib/agents/verifier.ts";
import type { LanguageModel } from "ai";

const noWait = async () => {};

test("retryHintMs reads hours, minutes, seconds and milliseconds", () => {
  assert.equal(retryHintMs("Please try again in 6.795s."), 6795);
  assert.equal(retryHintMs("Please try again in 450ms"), 450);
  assert.equal(retryHintMs("Please try again in 17m35.376s."), 1_055_376);
  assert.equal(retryHintMs("Please try again in 1h2m3s"), 3_723_000);
  assert.equal(retryHintMs("Please try again in 3m"), 180_000);
  assert.equal(retryHintMs("Please try again later."), null);
});

test("circuit breaker: a daily limit or 3 rate limits in a minute make every agent skip the model until reset", async () => {
  resetBreakers();
  const rateLimit = (message: string) => Object.assign(new Error(message), { statusCode: 429 });
  const now = 1_000_000;
  // daily limit: skipped until the hinted reset
  tripBreaker("daily-model", rateLimit("Rate limit reached on tokens per day (TPD). Please try again in 17m35s."), now);
  assert.equal(skippedUntil("daily-model", now + 1000), now + 1_055_000);
  assert.equal(skippedUntil("daily-model", now + 1_055_001), undefined); // reset passed: available again
  // per-minute limits: the third one within a minute opens the breaker for at least a minute
  for (const t of [0, 10_000]) assert.equal(tripBreaker("busy-model", rateLimit("Please try again in 2s"), now + t), undefined);
  assert.equal(tripBreaker("busy-model", rateLimit("Please try again in 2s"), now + 20_000), now + 80_000);
  // other errors never open it
  assert.equal(tripBreaker("other-model", Object.assign(new Error("high demand"), { statusCode: 503 }), now), undefined);

  // in callWithFallback: the open model is reported as skipped and not called; the next model answers
  resetBreakers();
  const [a, b] = ["breaker-a", "breaker-b"].map((modelId) => ({ modelId, provider: "groq.chat" }) as unknown as LanguageModel);
  const calls: string[] = [];
  const call = async (m: LanguageModel) => {
    const id = (m as { modelId: string }).modelId;
    calls.push(id);
    if (id === "breaker-a") throw rateLimit("Rate limit reached for model on tokens per day (TPD): Limit 200000. Please try again in 3m17s.");
    return "ok";
  };
  await callWithFallback([a, b], "facts", () => {}, call, noWait);
  const uses: ModelUse[] = [];
  await callWithFallback([a, b], "edits", (u) => uses.push(u), call, noWait);
  assert.deepEqual(calls, ["breaker-a", "breaker-b", "breaker-b"]); // a called once (no same-model retry), then skipped
  assert.equal(uses[0].skipped, true);
  assert.match(uses[0].error!, /^skipped: unavailable until \d\d:\d\d UTC$/);
  resetBreakers();
});

test("generateStructured treats an empty answer as a failed attempt and falls back", async () => {
  const answering = (modelId: string, text: string) =>
    new MockLanguageModelV4({
      modelId,
      doGenerate: async () => ({
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
        warnings: [],
      }),
    });
  const uses: ModelUse[] = [];
  const output = await generateStructured(
    [answering("gives-up", '{"fields": []}'), answering("answers", '{"fields": ["event"]}')],
    "fields",
    (u) => uses.push(u),
    { system: "s", prompt: "p", schema: z.object({ fields: z.array(z.string()) }), maxOutputTokens: 100, emptyIf: (o) => !o.fields.length && "no fields" },
  );
  assert.deepEqual(output, { fields: ["event"] });
  assert.deepEqual(uses.map((u) => [u.model, u.error ?? "ok"]), [["gives-up", "Empty output: no fields"], ["answers", "ok"]]);
});

test("retryDelayMs honors 'try again in Xs' up to 10 s, waits 3 s on 503, never retries other errors", () => {
  const err = (statusCode: number | undefined, message: string) => Object.assign(new Error(message), { statusCode });
  assert.equal(retryDelayMs(err(429, "Rate limit reached for model openai/gpt-oss-120b. Please try again in 6.795s.")), 7045);
  assert.equal(retryDelayMs(err(429, "Please try again in 450ms")), 700);
  assert.equal(retryDelayMs(err(429, "Please try again in 1m2.5s")), null); // longer than 10 s: fall back now
  assert.equal(retryDelayMs(err(429, "Quota exceeded. Please retry in 13.25s")), null);
  assert.equal(retryDelayMs(err(429, "Too many requests")), 2000); // no hint
  assert.equal(retryDelayMs(err(503, "This model is currently experiencing high demand.")), 3000);
  assert.equal(retryDelayMs(err(413, "Request too large: requested 9500, limit 8000")), null);
  assert.equal(retryDelayMs(err(401, "Invalid API Key")), null);
  assert.equal(retryDelayMs(new Error("The operation was aborted due to timeout")), null);
  assert.equal(retryDelayMs(new Error("Token budget: openai/gpt-oss-20b would exceed ~7000 tokens/min for over 20 s")), null); // local: no same-model retry
  assert.equal(retryDelayMs(err(429, "Rate limit reached on tokens per day (TPD). Please try again in 3m17.856s.")), null); // daily limit: fall back
});

test("reserveTokens queues calls past the per-minute budget and refuses what can never fit", async () => {
  let now = 1_000_000;
  const clock = { now: () => now, wait: async (ms: number) => void (now += ms) };
  const model = `test-model-${Date.now()}`;
  await reserveTokens(model, 6000, clock);
  const before = now;
  await reserveTokens(model, 2000, clock); // 8 000 > 7 000: waits for 1 000 tokens to refill (6 000/min → 10 s)
  assert.equal(now - before, 10_000);
  now += 30_000; // 40 s after the first call: 6 000 × 1/3 + 2 000 × 1/2 = 3 000 still counted
  const t = now;
  await reserveTokens(model, 3000, clock); // 6 000 ≤ 7 000: no wait
  assert.equal(now, t);
  await assert.rejects(reserveTokens(model, TPM_BUDGET + 1, clock), /larger than/);
  // a wait longer than 20 s falls back instead of queueing
  await assert.rejects(reserveTokens(model, 6500, clock), /Token budget: .*would exceed/);
});

test("citedExcerpt keeps the cited blocks and the headings, in document order", () => {
  const b = (id: string, type: "heading" | "paragraph") => ({ id, type, text: id });
  const blocks = [b("b1", "heading"), b("b2", "paragraph"), b("b3", "heading"), b("b4", "paragraph"), b("b5", "paragraph")];
  assert.deepEqual(citedExcerpt(blocks, ["b5", "b2", "b5"]).map((x) => x.id), ["b1", "b2", "b3", "b5"]);
});
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";

test("generateStructured falls back when a model returns invalid JSON or the wrong schema", async () => {
  const answering = (modelId: string, text: string) =>
    new MockLanguageModelV4({
      modelId,
      doGenerate: async () => ({
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }),
    });
  const uses: ModelUse[] = [];
  const output = await generateStructured(
    [answering("broken-json", '{"title": "oops"'), answering("wrong-schema", '{"title": 42}'), answering("good", '{"title": "ok"}')],
    "summary",
    (u) => uses.push(u),
    { system: "s", prompt: "p", schema: z.object({ title: z.string() }), maxOutputTokens: 100 },
  );
  assert.deepEqual(output, { title: "ok" });
  assert.deepEqual(uses.map((u) => [u.model, Boolean(u.error)]), [["broken-json", true], ["wrong-schema", true], ["good", false]]);
});

test("callWithFallback moves to the next model on failure, reports every attempt, throws if all fail", async () => {
  const [a, b] = ["model-a", "model-b"].map((modelId) => ({ modelId }) as unknown as LanguageModel);
  const uses: ModelUse[] = [];
  const result = await callWithFallback([a, b], "facts", (u) => uses.push(u), async (m) => {
    if (m === a) throw new Error("The operation was aborted due to timeout");
    return "ok";
  });
  assert.equal(result, "ok");
  assert.deepEqual(uses.map((u) => [u.step, u.model, Boolean(u.error)]), [["facts", "model-a", true], ["facts", "model-b", false]]);

  await assert.rejects(
    callWithFallback([a, b], "kb-judge", () => {}, async (m) => {
      throw new Error(`down: ${(m as { modelId: string }).modelId}`);
    }),
    /down: model-b/,
  );
});

test("callWithFallback retries a 429/503 once on the same model, then falls back", async () => {
  const [a, b] = ["model-a", "model-b"].map((modelId) => ({ modelId }) as unknown as LanguageModel);
  const busy = Object.assign(new Error("This model is experiencing high demand"), { statusCode: 503 });
  const calls: string[] = [];
  const uses: ModelUse[] = [];
  // a: busy, then answers on the retry
  let first = true;
  const r1 = await callWithFallback([a, b], "edits", (u) => uses.push(u), async (m) => {
    calls.push((m as { modelId: string }).modelId);
    if (first) throw ((first = false), busy);
    return "ok";
  }, noWait);
  assert.equal(r1, "ok");
  assert.deepEqual(calls, ["model-a", "model-a"]);
  // a: busy twice -> b; a non-transient error is not retried
  calls.length = 0;
  const r2 = await callWithFallback([a, b], "edits", () => {}, async (m) => {
    calls.push((m as { modelId: string }).modelId);
    if (m === a) throw busy;
    return "from b";
  }, noWait);
  assert.equal(r2, "from b");
  assert.deepEqual(calls, ["model-a", "model-a", "model-b"]);
  calls.length = 0;
  await callWithFallback([a, b], "edits", () => {}, async (m) => {
    calls.push((m as { modelId: string }).modelId);
    if (m === a) throw new Error("Invalid API Key");
    return "x";
  }, noWait);
  assert.deepEqual(calls, ["model-a", "model-b"]);
});

test("chunkMarkdown makes one chunk per section, prefixed with its heading path", () => {
  const chunks = chunkMarkdown(readFileSync("fixtures/knowledge/reglement-festival.md", "utf8"), "reglement");
  assert.deepEqual(chunks.map((c) => c.id), ["reglement#1", "reglement#2", "reglement#3", "reglement#4"]);
  assert.match(chunks[1].text, /^Règlement du Festival Solidaire 2026 > Article 2 — Bénévoles\n\n.*maximum 50 bénévoles/);
});

test("chunkMarkdown splits a long section on paragraphs with overlap", () => {
  const para = (n: number) => `Paragraph ${n} ` + "x".repeat(900);
  const chunks = chunkMarkdown(`# Long\n\n${para(1)}\n\n${para(2)}\n\n${para(3)}`, "doc");
  assert.equal(chunks.length, 2);
  assert.ok(chunks.every((c) => c.text.startsWith("Long\n\n") && c.text.length <= 2000 + 250));
  assert.ok(chunks[1].text.includes("x".repeat(150) + "\n\nParagraph 3")); // tail of paragraph 2 carried over
});

test("knowledgeBaseTexts works without vectors; hasVectors says when cosine search is possible", () => {
  const texts = knowledgeBaseTexts([{ name: "extra", text: "# Extra\n\n## Rule\nMax 10 people." }]);
  assert.ok(texts.some((c) => c.id === "extra#1" && c.embedding.length === 0));
  assert.equal(hasVectors(texts), false); // the extra doc has no vector: keyword search
  assert.equal(hasVectors(knowledgeBaseTexts()), true); // the prebuilt index alone has vectors
  assert.ok(keywordSearch(texts, "ciseaux génétiques CRISPR", 1)[0].id.startsWith("catalogue-musee")); // the museum catalogue
});

test("search ranks by cosine similarity and rejects a dimension mismatch", () => {
  const kb = [
    { id: "a#1", source: "a", text: "A", embedding: [1, 0] },
    { id: "a#2", source: "a", text: "B", embedding: [0, 1] },
    { id: "a#3", source: "a", text: "C", embedding: [0.7, 0.7] },
  ];
  assert.deepEqual(search(kb, [0, 1], 2).map((h) => h.id), ["a#2", "a#3"]);
  assert.throws(() => search(kb, [1, 0, 0], 2), /build-kb/);
});

test("toKbIssues keeps only grounded findings with citations, once each", () => {
  const facts = [{ entity: "inscriptions", attribute: "date limite", value: "20 janvier 2027", normalizedValue: "2027-01-20", blockId: "b6", singleValued: true }];
  const hits = [[{ id: "reglement#1", source: "reglement", text: "Title > Article 1\n\nJusqu'au 15 janvier.", embedding: [], score: 0.8 }]];
  const finding = { factIndex: 0, kind: "kb_conflict" as const, severity: "high" as const, description: "20 > 15", kbIds: ["kb:reglement#1"] };
  const issues = toKbIssues(
    [
      finding,
      finding, // duplicate
      { ...finding, kbIds: ["reglement#9"] }, // cites a chunk that was not retrieved
      { ...finding, factIndex: 5 }, // no such fact
    ],
    facts,
    hits,
  );
  assert.equal(issues.length, 1);
  assert.deepEqual(issues[0].kbSources, ["reglement#1"]);
  assert.deepEqual(issues[0].evidence, ["[b6] 20 janvier 2027", "[kb:reglement#1] Jusqu'au 15 janvier."]);
});

test("applyEdits applies in order, skips edits whose text is gone, keeps $ literal", () => {
  const e = (original: string, suggestion: string) =>
    ({ blockId: "b1", kind: "spelling" as const, original, suggestion, reason: "" });
  assert.equal(applyEdits("il accueilera 60 bénévoles", [e("accueilera", "accueillera")]), "il accueillera 60 bénévoles");
  assert.equal(applyEdits("a b c", [e("a b", "x"), e("b c", "y")]), "x c"); // second overlaps the first: skipped
  assert.equal(applyEdits("prix: 5", [e("5", "5 $& $1")]), "prix: 5 $& $1");
});

test("keepsFacts drops edits that change numbers or dates, keeps pure wording fixes", () => {
  const edit = (original: string, suggestion: string) =>
    ({ blockId: "b1", kind: "clarity" as const, original, suggestion, reason: "" });
  assert.equal(keepsFacts(edit("accueilera environ 60", "accueillera environ 60")), true);
  assert.equal(keepsFacts(edit("est de 1 200 €", "s'élève à 1 200 €")), true); // same number, other spacing
  assert.equal(keepsFacts(edit("1 200 €", "1 500 €")), false);
  assert.equal(keepsFacts(edit("jusqu'au 20 janvier 2027", "jusqu'au 15 janvier 2027")), false);
  assert.equal(keepsFacts(edit("dans deux semaines, le 3", "dans deux semaines")), false); // number dropped
});

test("ingest splits the fixture into headings, paragraphs and list items with ids", () => {
  const blocks = ingest(readFileSync("fixtures/doc-festival.md", "utf8"));
  assert.equal(blocks.length, 13);
  assert.deepEqual(blocks[0], { id: "b1", type: "heading", text: "Compte rendu de réunion — Festival Solidaire 2026" });
  assert.equal(blocks[1].type, "paragraph");
  assert.deepEqual(
    blocks.filter((b) => b.type === "list_item").map((b) => b.id),
    ["b12", "b13"],
  );
});

test("findContradictions compares normalized values: different = flagged, same value in another format = not", () => {
  const fact = (entity: string, attribute: string, value: string, normalizedValue: string, blockId: string) =>
    ({ entity, attribute, value, normalizedValue, blockId, singleValued: true });
  const issues = findContradictions([
    fact("Stand d'accueil", "budget", "1 200 €", "1200 EUR", "b9"),
    fact("stand d'accueil", "Budget", "1 500 €", "1500 EUR", "b14"),
    fact("appartement", "loyer", "1 250 €", "1250 EUR", "b4"),
    fact("appartement", "loyer", "1250 euros", "1250 eur", "b6"),
    fact("bail", "date de signature", "15 mars 2027", "2027-03-15", "b5"),
    fact("bail", "date de signature", "15/03/2027", "2027-03-15", "b6"),
  ]);
  assert.equal(issues.length, 1);
  assert.deepEqual(issues[0].blockIds, ["b9", "b14"]);
  assert.match(issues[0].description, /1 200 € ≠ 1 500 €/); // shows the values as written
});

test("applyCanonicalNames merges differently-named attributes so the contradiction is found", () => {
  const fact = (entity: string, attribute: string, value: string, blockId: string) =>
    ({ entity, attribute, value, normalizedValue: value, blockId, singleValued: true });
  const facts = [
    fact("association", "membres fin 2026", "142", "b5"),
    fact("association", "nombre d'adhérents au 31 décembre 2026", "158", "b12"),
    fact("association", "nombre d'adhérents en 2025", "120", "b12"),
  ];
  assert.equal(findContradictions(facts).length, 0); // raw names: no common group
  const named = applyCanonicalNames(facts, [
    { index: 0, entity: "association", attribute: "nombre d'adhérents en 2026" },
    { index: 1, entity: "association", attribute: "nombre d'adhérents en 2026" },
    { index: 2, entity: "association", attribute: "nombre d'adhérents en 2025" },
    { index: 9, entity: "x", attribute: "y" }, // unknown index: ignored
  ]);
  const issues = findContradictions(named);
  assert.equal(issues.length, 1);
  assert.deepEqual(issues[0].blockIds, ["b5", "b12"]);
  assert.match(issues[0].description, /142 ≠ 158/);
});

test("toMissingItems keeps vague/absent checklist fields only, and only grounded 'vague' claims", () => {
  const blocks = [
    { id: "b1", type: "paragraph" as const, text: "La prochaine réunion aura lieu dans deux semaines." },
    { id: "b2", type: "paragraph" as const, text: "Cordialement, Sophie Bernard" },
  ];
  const check = (field: string, status: "present" | "vague" | "absent", blockId = "", quote = "") => ({
    field, status, blockId, quote, entity: "x", attribute: field, description: field, severity: "high" as const,
  });
  const items = toMissingItems(
    [
      check("Next meeting date and place", "vague", "b1", "dans deux semaines"), // grounded: kept, with evidence
      check("meeting date", "absent"), // kept
      check("signature", "present", "b2", "Sophie Bernard"), // present: dropped
      check("deadline for each action item", "vague", "b1", "avant le 15 mars"), // quote not in the block: dropped
      check("sender phone number", "absent"), // not in the checklist: dropped
    ],
    ["meeting date", "signature", "deadline for each action item", "next meeting date and place"],
    blocks,
    true, // letters/emails: severity capped at low
  );
  assert.deepEqual(items.map((m) => m.attribute), ["Next meeting date and place", "meeting date"]);
  assert.deepEqual(items[0].issue.evidence, ["[b1] dans deux semaines"]);
  assert.ok(items.every((m) => m.issue.severity === "low"));
});

test("dropMissingCoveredByContradictions drops restatements of a contradiction, keeps other missing info", () => {
  const groups = [
    [
      { entity: "stage", attribute: "durée", value: "6 mois", normalizedValue: "6 months", blockId: "b3", singleValued: true },
      { entity: "stage", attribute: "durée", value: "4 mois", normalizedValue: "4 months", blockId: "b5", singleValued: true },
    ],
  ];
  const missing = (entity: string, attribute: string, blockIds: string[]) => ({
    entity,
    attribute,
    issue: { kind: "missing" as const, severity: "low" as const, description: entity, blockIds, evidence: [], kbSources: [] },
  });
  const kept = dropMissingCoveredByContradictions(
    [
      missing("stage", "durée du stage", []), // same subject, longer name
      missing("candidature", "cohérence", ["b3", "b5"]), // other names, but points at both contradicting blocks
      missing("stage", "date de début", ["b3"]), // different attribute: keep
      missing("candidate", "téléphone", []), // unrelated: keep
    ],
    groups,
  );
  assert.deepEqual(kept.map((m) => m.attribute), ["date de début", "téléphone"]);
});

test("findContradictions never flags multi-valued attributes or values listed in one block", () => {
  const fact = (attribute: string, value: string, blockId: string, singleValued: boolean) =>
    ({ entity: "inès", attribute, value, normalizedValue: value, blockId, singleValued });
  assert.deepEqual(
    findContradictions([
      // tools across blocks: a list, not a conflict
      fact("outil", "Python", "b4", false),
      fact("outil", "Pandas", "b4", false),
      fact("outil", "SQL", "b5", false),
      // the model voted "multi" once: treated as a list
      fact("langue", "français", "b4", true),
      fact("langue", "anglais", "b6", false),
      // two values in the same block (e.g. "6 or 4 months"): not a contradiction
      fact("durée", "6 mois", "b3", true),
      fact("durée", "4 mois", "b3", true),
    ]),
    [],
  );
  // the same single-valued attribute in another block with another value is one
  const issues = findContradictions([fact("durée de stage", "6 mois", "b3", true), fact("durée de stage", "4 mois", "b6", true)]);
  assert.equal(issues.length, 1);
  assert.deepEqual(issues[0].blockIds, ["b3", "b6"]);
});

test("qualityScore weights severities, counts edits as low, floors at 0", () => {
  const issue = (severity: "low" | "medium" | "high") => ({
    kind: "missing" as const, severity, description: "", blockIds: [], evidence: [], kbSources: [],
  });
  const edit = { blockId: "b1", kind: "spelling" as const, original: "a", suggestion: "b", reason: "" };
  assert.equal(qualityScore([issue("high"), issue("medium"), issue("low")], [edit]), 100 - 10 - 5 - 2 - 2);
  assert.equal(qualityScore(Array(11).fill(issue("high")), []), 0);
});
