import { parseDocument } from "yaml";
import type { ContentBlock } from "./schema.ts";
export function lines(text: string, start = 0) {
  const result: { text: string; start: number; end: number; code: boolean }[] =
    [];
  let offset = start,
    fence = "",
    width = 0;
  for (const match of text.slice(start).matchAll(/[^\n]*(?:\n|$)/g)) {
    if (!match[0]) break;
    const line = match[0].replace(/\r?\n$/, "");
    const token = /^(?:\s*>\s*)* {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    const code = Boolean(fence || token);
    if (token) {
      if (!fence) {
        fence = token[1][0];
        width = token[1].length;
      } else if (
        fence === token[1][0] &&
        token[1].length >= width &&
        !token[2].trim()
      )
        fence = "";
    }
    result.push({
      text: line,
      start: offset,
      end: offset + match[0].length,
      code,
    });
    offset += match[0].length;
  }
  if (fence) throw Error("Unclosed code fence");
  return result;
}
export function parseBlocks(text: string, start = 0): ContentBlock[] {
  const rows = lines(text, start),
    blocks: ContentBlock[] = [];
  let open: ContentBlock | undefined;
  const seen = new Set<string>(),
    owners = new Map<string, string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.code || !r.text.includes("<!-- dnd:block:")) continue;
    if (r.text.trim() === "<!-- dnd:block:end -->") {
      if (!open) throw Error("Unexpected block end");
      open.raw = text.slice(open.start, r.start);
      open.end = r.end;
      blocks.push(open);
      open = undefined;
      continue;
    }
    if (r.text.trim() !== "<!-- dnd:block:start" || open)
      throw Error("Malformed or nested marker");
    const header: string[] = [];
    while (++i < rows.length && rows[i].text.trim() !== "-->")
      header.push(rows[i].text);
    if (i === rows.length) throw Error("Unterminated marker header");
    const doc = parseDocument(header.join("\n"));
    if (doc.errors.length || doc.warnings.length)
      throw Error("Invalid marker YAML");
    const m = doc.toJS();
    for (const key of ["block_id", "version_id", "source_id", "type"])
      if (typeof m?.[key] !== "string" || !m[key].trim())
        throw Error("Missing marker " + key);
    if (m.schema_version !== 1 || seen.has(m.block_id))
      throw Error("Unsupported schema or duplicate block " + m.block_id);
    if (owners.has(m.version_id) && owners.get(m.version_id) !== m.source_id)
      throw Error("Conflicting version ownership");
    owners.set(m.version_id, m.source_id);
    seen.add(m.block_id);
    open = {
      blockId: m.block_id,
      versionId: m.version_id,
      sourceId: m.source_id,
      type: m.type,
      schemaVersion: 1,
      metadata: m,
      sourcePage: m.source_page,
      sourceSection: m.source_section,
      reviewStatus: m.review_status,
      start: rows[i].end,
      end: 0,
      raw: "",
    };
  }
  if (open) throw Error("Missing block end");
  return blocks;
}
