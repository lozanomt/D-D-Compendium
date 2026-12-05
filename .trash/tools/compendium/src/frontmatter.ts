import { parseDocument, isMap } from "yaml";
import type { Metadata } from "./schema.ts";
export function frontmatter(text: string) {
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(
    text,
  );
  if (!match || match.index !== 0)
    throw Error("Missing or unterminated YAML frontmatter");
  const doc = parseDocument(match[1], { uniqueKeys: true });
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents))
    throw Error(
      "Invalid frontmatter: " +
        [...doc.errors, ...doc.warnings].map((e) => e.message).join(", "),
    );
  return {
    metadata: doc.toJS({ maxAliasCount: 25 }) as Metadata,
    bodyStart: match[0].length,
    raw: match[0],
  };
}
export function decode(bytes: Buffer) {
  const text = bytes.toString("utf8");
  if (!Buffer.from(text).equals(bytes)) throw Error("Non-UTF-8 input");
  return text;
}
