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

/** "groq 9 calls (1 failed) ~12.3k tok · gemini 2 calls (2 failed) ~3.1k tok" */
export const formatUsage = (usage: ProviderUsage) =>
  Object.entries(usage)
    .map(([p, u]) => `${p} ${u.calls} call${u.calls === 1 ? "" : "s"}${u.failed ? ` (${u.failed} failed)` : ""}${u.skipped ? `, ${u.skipped} skipped` : ""} ~${(u.tokens / 1000).toFixed(1)}k tok`)
    .join(" · ") || "no model calls";
