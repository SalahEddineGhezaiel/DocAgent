import type { ModelUse, Provider } from "./models.ts";

// Provider usage for one run, from the trace's model attempts. Pure code (type-only imports), so the UI can use it.

export type ProviderUsage = Partial<Record<Provider, { calls: number; failed: number; skipped: number; tokens: number }>>;

/** Calls, failed calls and tokens per provider. Failed attempts count their estimate, as the limiter does. */
export function usageByProvider(uses: ModelUse[]): ProviderUsage {
  const usage: ProviderUsage = {};
  for (const u of uses) {
    const p = (usage[u.provider] ??= { calls: 0, failed: 0, skipped: 0, tokens: 0 });
    if (u.skipped) {
      p.skipped += 1; // the circuit breaker skipped it: no call was made
      continue;
    }
    p.calls += 1;
    if (u.error) p.failed += 1;
    p.tokens += u.tokens ?? 0;
  }
  return usage;
}

/** The distinct models that answered (short ids, e.g. "glm-4.5-flash", "gpt-oss-20b"), in order. */
export const answeredBy = (uses: ModelUse[]) => [...new Set(uses.filter((u) => !u.error).map((u) => u.model.split("/").at(-1)!))];

/** Attempts that did not answer (failed or skipped): what made the agent fall back. */
export const fallbackCount = (uses: ModelUse[]) => uses.filter((u) => u.error).length;

/** One calm line for a failed agent, from its attempts: never a raw API error. */
export function calmError(uses: ModelUse[]): string {
  const failed = uses.filter((u) => u.error).map((u) => u.error!);
  if (failed.length && failed.every((e) => /^(429|503)|^skipped|Token budget|rate limit|high demand|overloaded/i.test(e))) {
    return "All models are busy or out of their free quota right now. Try again in a few minutes.";
  }
  if (failed.length && failed.every((e) => /timeout|aborted/i.test(e))) return "The models took too long to answer. Try again.";
  if (failed.some((e) => /^401|api key/i.test(e))) return "A provider rejected its API key. Check the keys (GET /api/health).";
  return "This step could not be completed. See details.";
}

/** "groq 9 calls (1 failed) ~12.3k tok · gemini 2 calls (2 failed) ~3.1k tok" */
export const formatUsage = (usage: ProviderUsage) =>
  Object.entries(usage)
    .map(([p, u]) => `${p} ${u.calls} call${u.calls === 1 ? "" : "s"}${u.failed ? ` (${u.failed} failed)` : ""}${u.skipped ? `, ${u.skipped} skipped` : ""} ~${(u.tokens / 1000).toFixed(1)}k tok`)
    .join(" · ") || "no model calls";
