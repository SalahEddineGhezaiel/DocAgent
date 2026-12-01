import type { Edit, Issue } from "./schemas.ts";

const WEIGHT = { high: 10, medium: 5, low: 2 } as const;

// Quality score: start at 100, subtract weighted issues and edits (edits count as low), floor 0.
// Pure code with no server imports: the UI recomputes it live as edits are accepted.
export function qualityScore(issues: Issue[], edits: Edit[]): number {
  const penalty = issues.reduce((sum, i) => sum + WEIGHT[i.severity], 0) + edits.length * WEIGHT.low;
  return Math.max(0, 100 - penalty);
}
