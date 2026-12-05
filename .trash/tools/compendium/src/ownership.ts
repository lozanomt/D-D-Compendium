import path from "node:path";
import { lines } from "./blocks.ts";
import { id } from "./validation.ts";
import type { Evidence } from "./source-manifests.ts";
export interface Insertion {
  offset: number;
  text: string;
}
export function propose(
  text: string,
  start: number,
  entityId: string,
  type: string,
  evidence: Evidence[],
  sourceIds: string[],
) {
  const rows = lines(text, start),
    insertions: Insertion[] = [],
    review: string[] = [];
  const seen = new Set<string>(),
    eol = text.includes("\r\n") ? "\r\n" : "\n";
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.code || !row.text.startsWith("## ")) continue;
    const heading = row.text.slice(3).trim();
    const candidates = evidence.filter(
      (e) => e.heading === heading && sourceIds.includes(e.sourceId),
    );
    if (!candidates.length) continue;
    let first = i + 1;
    while (first < rows.length && !rows[first].text.trim()) first++;
    const callout = /^>\s*\[!([\w-]+)\]/.exec(rows[first]?.text ?? "");
    if (!callout) {
      review.push("No source card under " + heading);
      continue;
    }
    let last = first;
    while (last + 1 < rows.length && rows[last + 1].text.startsWith(">"))
      last++;
    const citations = rows
      .slice(first, last + 1)
      .filter((r) => !r.code && /^>\s*\*\*Source:\*\*/i.test(r.text));
    const pdf =
      citations.length === 1
        ? /\[\[([^#|\]]+\.pdf)(?:#page=(\d+))?/i.exec(citations[0].text)
        : null;
    const matches = candidates.filter(
      (e) => pdf && path.posix.basename(pdf[1]) === e.pdf,
    );
    const trailing =
      citations.length === 1 &&
      rows
        .slice(rows.indexOf(citations[0]) + 1, last + 1)
        .some((r) => !/^>\s*$/.test(r.text));
    if (trailing || matches.length !== 1 || seen.has(matches[0]?.sourceId)) {
      review.push("Ambiguous ownership under " + heading);
      continue;
    }
    const e = matches[0];
    seen.add(e.sourceId);
    const version = id("version", entityId, e.sourceId),
      block = id("block", version, "card");
    const kind = callout[1] === "info" ? type : callout[1];
    if (!/^[\w-]+$/.test(kind)) throw Error("Unsafe block type");
    const header = [
      "<!-- dnd:block:start",
      "block_id: " + block,
      "version_id: " + version,
      "source_id: " + e.sourceId,
      "type: " + kind,
      "schema_version: 1",
      ...(pdf?.[2] ? ["source_page: " + pdf[2]] : []),
      "-->",
      "",
    ].join(eol);
    insertions.push(
      { offset: Buffer.byteLength(text.slice(0, row.start)), text: header },
      {
        offset: Buffer.byteLength(text.slice(0, rows[last].end)),
        text:
          (text[rows[last].end - 1] === "\n" ? "" : eol) +
          "<!-- dnd:block:end -->" +
          eol,
      },
    );
  }
  if (sourceIds.some((s) => !seen.has(s)))
    review.push("One or more source versions lack corroborated boundaries");
  return { insertions: review.length ? [] : insertions, review };
}
