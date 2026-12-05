import { createHash } from "node:crypto";
export const sha = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export const id = (kind: string, ...fields: string[]) =>
  kind + "-" + sha(JSON.stringify(fields)).slice(0, 32);
export function unique(values: string[], label: string) {
  if (new Set(values).size !== values.length) throw Error("Duplicate " + label);
}
export function strings(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((x) => typeof x !== "string"))
    throw Error("Invalid " + label);
  return value;
}
