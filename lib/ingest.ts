import type { Block } from "./schemas.ts";

// shortcut: Markdown/plain text only; PDF (unpdf) and DOCX (mammoth) -> markdown come with the upload UI.
export function ingest(markdown: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const push = (type: Block["type"], text: string) => {
    if (text.trim()) blocks.push({ id: `b${blocks.length + 1}`, type, text: text.trim() });
  };
  const flush = () => {
    push("paragraph", para.join(" "));
    para = [];
  };

  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    const item = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (heading || item) {
      flush();
      push(heading ? "heading" : "list_item", (heading ?? item)![1]);
    } else if (!line.trim()) {
      flush();
    } else if (!para.length && blocks.at(-1)?.type === "list_item" && /^\s+/.test(line)) {
      blocks.at(-1)!.text += " " + line.trim(); // indented continuation of a list item
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return blocks;
}

// Headings ("## ") and list items ("- ") are marked so models don't read a heading as an empty section.
const MARKER: Record<Block["type"], string> = { heading: "## ", list_item: "- ", paragraph: "" };
export const formatBlocks = (blocks: Block[]) => blocks.map((b) => `[${b.id}] ${MARKER[b.type]}${b.text}`).join("\n");
