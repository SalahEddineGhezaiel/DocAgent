import type { CSSProperties } from "react";
import type { Edit, Issue } from "@/lib/schemas";

export type FindingKind = Edit["kind"] | Issue["kind"];
export type DocAgentTheme = Partial<Record<"accent" | FindingKind, string>>;

export const DEFAULT_THEME: Required<DocAgentTheme> = {
  accent: "#4f46e5",
  spelling: "#dc2626",
  grammar: "#ea580c",
  clarity: "#ca8a04",
  simplify: "#2563eb",
  contradiction: "#9333ea",
  missing: "#0d9488",
  kb_conflict: "#db2777",
};

export const KIND_LABEL: Record<FindingKind, string> = {
  spelling: "Spelling",
  grammar: "Grammar",
  clarity: "Clarity",
  simplify: "Simplify",
  contradiction: "Contradiction",
  missing: "Missing info",
  kb_conflict: "Conflicts with reference",
};

/** Theme colors become CSS variables (--da-accent, --da-spelling, ...) on the DocAgent root. */
export const themeVars = (theme: DocAgentTheme = {}) =>
  Object.fromEntries(Object.entries({ ...DEFAULT_THEME, ...theme }).map(([k, v]) => [`--da-${k}`, v])) as CSSProperties;

export const accentButton: CSSProperties = { backgroundColor: "var(--da-accent)", color: "white" };

/** A theme color mixed with transparency: works with any CSS color and in light/dark mode. */
export const tint = (key: "accent" | FindingKind, percent: number) =>
  `color-mix(in srgb, var(--da-${key}) ${percent}%, transparent)`;
