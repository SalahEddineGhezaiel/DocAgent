// Code-only parts of the pipeline (no LLM calls). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ingest } from "../lib/ingest.ts";
import { findContradictions } from "../lib/agents/consistency.ts";
import { qualityScore } from "../lib/score.ts";
import { keepsFacts } from "../lib/agents/editor.ts";
import { applyEdits } from "../lib/apply-edits.ts";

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

test("findContradictions flags differing values and ignores formatting differences", () => {
  const issues = findContradictions([
    { entity: "Stand d'accueil", attribute: "budget", value: "1 200 €", blockId: "b9" },
    { entity: "stand d'accueil", attribute: "Budget", value: "1 500 €", blockId: "b14" },
    { entity: "festival", attribute: "bénévoles", value: "60", blockId: "b5" },
    { entity: "festival", attribute: "bénévoles", value: " 60 ", blockId: "b6" },
  ]);
  assert.equal(issues.length, 1);
  assert.deepEqual(issues[0].blockIds, ["b9", "b14"]);
});

test("qualityScore weights severities, counts edits as low, floors at 0", () => {
  const issue = (severity: "low" | "medium" | "high") => ({
    kind: "missing" as const, severity, description: "", blockIds: [], evidence: [], kbSources: [],
  });
  const edit = { blockId: "b1", kind: "spelling" as const, original: "a", suggestion: "b", reason: "" };
  assert.equal(qualityScore([issue("high"), issue("medium"), issue("low")], [edit]), 100 - 10 - 5 - 2 - 2);
  assert.equal(qualityScore(Array(11).fill(issue("high")), []), 0);
});
