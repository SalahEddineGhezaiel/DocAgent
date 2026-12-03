export type Chunk = { id: string; source: string; text: string };
export type EmbeddedChunk = Chunk & { embedding: number[]; model?: string }; // model: set in data/kb-index.json

// shortcut: ~4 characters per token instead of a real tokenizer; fine for sizing chunks.
const MAX_CHARS = 500 * 4;
const OVERLAP_CHARS = 50 * 4;

/**
 * Splits a Markdown document into chunks: one per heading section, each prefixed with its heading path
 * ("Title > Article 1") so a chunk makes sense on its own. A section longer than ~500 tokens is split
 * on paragraphs, and each piece starts with the last ~50 tokens of the previous one.
 * Ids are `${source}#1`, `${source}#2`, … (cited as [kb:source#n]).
 */
export function chunkMarkdown(markdown: string, source: string): Chunk[] {
  const sections: { path: string; paragraphs: string[] }[] = [];
  const headings: string[] = [];
  for (const raw of markdown.replace(/\r\n?/g, "\n").split(/\n{2,}|\n(?=#{1,6}\s)/)) {
    const para = raw.trim();
    if (!para) continue;
    const heading = para.match(/^(#{1,6})\s+(.*)$/m);
    if (heading && para.startsWith("#")) {
      headings.length = heading[1].length - 1; // drop deeper or same-level headings
      headings[heading[1].length - 1] = heading[2].trim();
      sections.push({ path: headings.filter(Boolean).join(" > "), paragraphs: [] });
      const body = para.slice(heading[0].length).trim(); // text on the lines right under the heading
      if (body) sections.at(-1)!.paragraphs.push(body);
    } else {
      if (!sections.length) sections.push({ path: "", paragraphs: [] });
      sections.at(-1)!.paragraphs.push(para);
    }
  }

  const texts: string[] = [];
  for (const { path, paragraphs } of sections) {
    if (!paragraphs.length) continue; // a heading with nothing under it (e.g. the title before Article 1)
    const prefix = path ? `${path}\n\n` : "";
    let current = "";
    // shortcut: a single paragraph longer than MAX_CHARS stays one chunk; split on sentences if KB docs ever have such walls of text.
    for (const para of paragraphs) {
      if (current && current.length + para.length + 2 > MAX_CHARS) {
        texts.push(prefix + current);
        current = current.slice(-OVERLAP_CHARS);
      }
      current = current ? `${current}\n\n${para}` : para;
    }
    texts.push(prefix + current);
  }
  return texts.map((text, i) => ({ id: `${source}#${i + 1}`, source, text }));
}
