import { sha } from "./validation.ts";
import type { Insertion } from "./ownership.ts";
export function insert(original: Buffer, edits: Insertion[]) {
  const pieces: Buffer[] = [],
    ranges: { start: number; length: number }[] = [];
  let start = 0,
    added = 0;
  for (const edit of edits) {
    if (
      !Number.isSafeInteger(edit.offset) ||
      edit.offset < start ||
      edit.offset > original.length
    )
      throw Error("Invalid insertion offset");
    const bytes = Buffer.from(edit.text);
    pieces.push(original.subarray(start, edit.offset), bytes);
    ranges.push({ start: edit.offset + added, length: bytes.length });
    added += bytes.length;
    start = edit.offset;
  }
  pieces.push(original.subarray(start));
  const output = Buffer.concat(pieces);
  verify(original, output, ranges);
  return { output, ranges };
}
export function verify(
  original: Buffer,
  result: Buffer,
  ranges: { start: number; length: number }[],
) {
  const pieces: Buffer[] = [];
  let offset = 0;
  for (const range of ranges) {
    pieces.push(result.subarray(offset, range.start));
    offset = range.start + range.length;
  }
  pieces.push(result.subarray(offset));
  if (!Buffer.concat(pieces).equals(original))
    throw Error("Preservation mismatch " + sha(original));
}
