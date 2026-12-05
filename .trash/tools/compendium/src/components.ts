import { lines } from "./blocks.ts";
import type { ContentBlock } from "./schema.ts";
export interface Candidate {
  kind: string;
  name: string;
  body: string;
  raw: string;
  explicit?: string;
}
export function components(block: ContentBlock) {
  const result: Candidate[] = [];
  let section = "property",
    explicit: string | undefined;
  for (const r of lines(block.raw)) {
    if (r.code) continue;
    const line = r.text.replace(/^>\s?/, "");
    const heading = /^####\s+(.+)/.exec(line);
    if (heading) {
      section = heading[1].trim().toLowerCase();
      continue;
    }
    const marker = /^<!-- dnd:component_id:\s*([\w.-]+)\s*-->$/.exec(line);
    if (marker) {
      explicit = marker[1];
      continue;
    }
    const field = /^\*\*([^*]+?):\*\*\s*(.+)/.exec(line);
    const action = /^\*{3}(.+?)\.?\*{3}\s*(.+)/.exec(line);
    const m = field ?? action;
    if (m && m[1] !== "Source") {
      result.push({
        kind: field ? "property" : section,
        name: m[1],
        body: m[2],
        raw: r.text,
        explicit,
      });
      explicit = undefined;
    }
    for (const ability of line.matchAll(
      /\*\*(Str|Dex|Con|Int|Wis|Cha)\*\*\s*\|\s*(\d+)\s*\|\s*([+-]?\d+)\s*\|\s*([+-]?\d+)/gi,
    ))
      result.push({
        kind: "ability",
        name: ability[1],
        body: JSON.stringify({
          score: +ability[2],
          modifier: +ability[3],
          save: +ability[4],
        }),
        raw: r.text,
      });
  }
  return { value: result, status: "partial" as const, raw: block.raw };
}
