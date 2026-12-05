import fs from "node:fs";
import path from "node:path";
import registry from "../config/sources.json" with { type: "json" };
import { unique } from "./validation.ts";
export { registry };
export interface Evidence {
  sourceId: string;
  entityId: string;
  file: string;
  heading: string;
  pages: number[];
  pdf: string;
}
export function vaultRegistry(root: string): typeof registry {
  const file = path.join(root, "tools/compendium/config/sources.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : registry;
}
export function loadManifests(root: string, registry = vaultRegistry(root)) {
  unique(
    registry.sources.map((s) => s.sourceId),
    "registry ID",
  );
  if (registry.schemaVersion !== 1)
    throw Error("Unsupported source registry version");
  const evidence: Evidence[] = [];
  for (const source of registry.sources) {
    if (
      typeof source.installed !== "boolean" ||
      !source.sourceId ||
      !source.name
    )
      throw Error("Invalid source registration");
    for (const p of [source.manifestPath, source.pdfPath, source.documentPath])
      if (
        p &&
        (!p.startsWith("Sources/") ||
          p.split(/[\\/]/).includes("..") ||
          p.includes("\\") ||
          p.includes(":"))
      )
        throw Error("Invalid source path " + p);
    if (!source.installed) continue;
    const file = path.join(root, source.manifestPath);
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    if (doc.source_id !== source.sourceId || !Array.isArray(doc.entities))
      throw Error("Invalid manifest " + file);
    for (const record of doc.entities) {
      if (
        typeof record.entity !== "string" ||
        !record.entity.startsWith("Compendium/") ||
        record.entity.split("/").includes("..") ||
        !record.entity_id ||
        !record.section
      )
        throw Error("Invalid record in " + file);
      evidence.push({
        sourceId: source.sourceId,
        entityId: record.entity_id,
        file: record.entity.replace(/\.md$/i, "") + ".md",
        heading: record.section,
        pages: record.source_pages ?? [],
        pdf: source.pdfPath ? path.basename(source.pdfPath) : "",
      });
    }
  }
  return evidence;
}
