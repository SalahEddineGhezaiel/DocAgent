import type { Edit } from "./schemas.ts";

// Applies accepted edits to one block's text, in order. An edit whose `original` no longer appears
// (it overlapped an earlier accepted edit) is skipped. The replacer function keeps `$` in suggestions literal.
export const applyEdits = (text: string, edits: Edit[]) =>
  edits.reduce((t, e) => t.replace(e.original, () => e.suggestion), text);
