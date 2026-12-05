import fs from "node:fs";
import path from "node:path";
import { policy } from "./protection.ts";
import { decode, frontmatter } from "./frontmatter.ts";
import { parseBlocks } from "./blocks.ts";
import { propose } from "./ownership.ts";
import { insert } from "./preservation.ts";
import { sha, id, strings, unique } from "./validation.ts";
import { loadManifests, vaultRegistry } from "./source-manifests.ts";
import { components } from "./components.ts";
import { reconcile, type Identity } from "./identity.ts";
import { relationships } from "./relationships.ts";
import type {
  Entity,
  SourceVersion,
  ContentBlock,
  Component,
  Diagnostic,
} from "./schema.ts";
export interface Scope {
  file?: string;
  directory?: string;
  type?: string;
}
export interface Change {
  file: string;
  before: string;
  after: string;
  insertions: ReturnType<typeof propose>["insertions"];
}
export function build(
  root: string,
  initial: Identity[] = [],
  scope: Scope = {},
) {
  const guard = policy(root), registry = vaultRegistry(root),
    evidence = loadManifests(root, registry);
  const resources: Diagnostic[] = [];
  for (const s of registry.sources.filter(source => source.installed))
    for (const p of [s.pdfPath, s.documentPath])
      if (p && !fs.existsSync(path.join(root, p)))
        resources.push({
          file: p,
          severity: "review",
          message: "Registered source resource missing: " + s.sourceId,
        });
  const files = guard.discover(),
    entities: Entity[] = [],
    versions: SourceVersion[] = [],
    blocks: ContentBlock[] = [],
    mechanics: Component[] = [];
  const hashes: Record<string, string> = {},
    diagnostics: Diagnostic[] = resources,
    changes: Change[] = [];
  const keys = new Map<string, string>(),
    lookup = new Map<string, string[]>(),
    blockOwners = new Map<string, Entity>();
  let state = initial.slice();
  for (const file of files) {
    const bytes = fs.readFileSync(path.join(root, file)),
      text = decode(bytes);
    hashes[file] = sha(bytes);
    if (
      [
        "Compendium/Character Options/Character Options.md",
        "Compendium/Items/Items.md",
        "Compendium/Lore/Lore.md",
        "Compendium/Rules/Rules.md",
      ].includes(file)
    )
      continue;
    let meta;
    try {
      meta = frontmatter(text);
    } catch (err) {
      diagnostics.push({ file, severity: "review", message: String(err) });
      continue;
    }
    const m = meta.metadata,
      entityId = m.entity_id,
      entityType = m.entity_type;
    if (
      typeof entityId !== "string" ||
      !entityId ||
      typeof entityType !== "string"
    ) {
      diagnostics.push({
        file,
        severity: "review",
        message: "Missing canonical identity or type",
      });
      continue;
    }
    const aliases = strings(m.merged_entity_ids, "merged_entity_ids");
    for (const key of [entityId, ...aliases]) {
      if (keys.has(key))
        throw Error("Duplicate canonical or historical ID: " + key);
      keys.set(key, entityId);
      lookup.set(key, [entityId]);
    }
    const sourceIds = strings(m.source_ids, "source_ids");
    if (sourceIds.some((s) => !registry.sources.some((r) => r.sourceId === s)))
      throw Error("Unknown source in " + file);
    const name = path.basename(file, ".md");
    const entity: Entity = {
      entityId,
      entityType,
      name,
      markdownPath: file,
      sourceIds,
      versionIds: [],
      tags: strings(m.tags, "tags"),
      metadata: m,
    };
    entities.push(entity);
    for (const label of [
      name,
      file.slice(0, -3),
      ...strings(m.aliases, "aliases"),
    ])
      lookup.set(label, [...new Set([...(lookup.get(label) ?? []), entityId])]);
    const records = evidence.filter(
      (e) => e.file === file && [entityId, ...aliases].includes(e.entityId),
    );
    let parsed = parseBlocks(text, meta.bodyStart);
    const legacy = parsed.length === 0;
    if (!parsed.length) {
      const plan = propose(
        text,
        meta.bodyStart,
        entityId,
        entityType,
        records,
        sourceIds,
      );
      for (const message of plan.review)
        diagnostics.push({ file, severity: "review", message });
      if (plan.insertions.length) {
        const { output } = insert(bytes, plan.insertions);
        const projected = decode(output);
        parsed = parseBlocks(projected, meta.bodyStart);
        parsed.forEach((b, i) => {
          const open = plan.insertions[2 * i],
            close = plan.insertions[2 * i + 1];
          b.start = open.offset;
          b.end = close.offset;
          b.raw = decode(bytes.subarray(b.start, b.end));
          b.metadata.origin = "inferred-from-legacy-card";
        });
        if (
          (!scope.file || scope.file === file) &&
          (!scope.directory ||
            file.startsWith(scope.directory.replace(/\/$/, "") + "/")) &&
          (!scope.type || scope.type === entityType)
        )
          changes.push({
            file,
            before: hashes[file],
            after: sha(output),
            insertions: plan.insertions,
          });
      }
    }
    if (!legacy) {
      for (const b of parsed) {
        b.end =
          Buffer.byteLength(text.slice(0, b.start)) + Buffer.byteLength(b.raw);
        b.start = Buffer.byteLength(text.slice(0, b.start));
      }
    }
    for (const block of parsed) {
      if (!sourceIds.includes(block.sourceId))
        throw Error("Unexpected block source in " + file);
      blockOwners.set(block.blockId, entity);
      blocks.push(block);
    }
    for (const source of sourceIds) {
      const owned = parsed.filter((b) => b.sourceId === source);
      const ids = owned.length
        ? [...new Set(owned.map((b) => b.versionId))]
        : records.some((r) => r.sourceId === source)
          ? [id("version", entityId, source)]
          : [];
      if (!owned.length)
        diagnostics.push({
          file,
          severity: "review",
          message: "Unparsed source cards: " + source,
        });
      for (const versionId of ids) {
        entity.versionIds.push(versionId);
        versions.push({
          entityId,
          versionId,
          sourceId: source,
          blockIds: owned
            .filter((b) => b.versionId === versionId)
            .map((b) => b.blockId),
        });
      }
    }
  }
  unique(
    versions.map((v) => v.versionId),
    "version ID",
  );
  unique(
    blocks.map((b) => b.blockId),
    "block ID",
  );
  const edges = new Map<string, ReturnType<typeof relationships>[number]>();
  const histories = new Map<string, Identity[]>();
  for (const row of state) {
    const group = histories.get(row.blockId) ?? [];
    group.push(row);
    histories.set(row.blockId, group);
  }
  const nextState: Identity[] = [];
  for (const block of blocks) {
    const owner = blockOwners.get(block.blockId)!;
    const candidates = components(block).value,
      previous = histories.get(block.blockId) ?? [];
    const componentRows = new Map<string, string>();
    try {
      const result = reconcile(block.blockId, candidates, previous);
      nextState.push(...result.state);
      for (const [i, r] of result.selected.entries())
        if (candidates[i].kind !== "ability")
          componentRows.set(candidates[i].raw, r.componentId);
      result.selected.forEach((row, i) =>
        mechanics.push({
          componentId: row.componentId,
          componentType: row.kind,
          name: row.name,
          versionId: block.versionId,
          blockId: block.blockId,
          data: {
            value:
              row.kind === "ability"
                ? JSON.parse(candidates[i].body)
                : candidates[i].body,
            rawMarkdown: candidates[i].raw,
            status: "partial",
          },
          provenance: {
            sourceId: block.sourceId,
            sourcePage: block.sourcePage,
            markdownPath: owner.markdownPath,
          },
        }),
      );
    } catch (err) {
      diagnostics.push({
        file: owner.markdownPath,
        severity: "review",
        message: String(err),
      });
      nextState.push(...previous);
      const i = changes.findIndex((c) => c.file === owner.markdownPath);
      if (i >= 0) changes.splice(i, 1);
    }
    histories.delete(block.blockId);
    for (const edge of relationships(owner, block, lookup, componentRows))
      edges.set(edge.relationshipId, edge);
  }
  // Keep mappings for missing or currently unparseable blocks available for review.
  state = [...nextState, ...[...histories.values()].flat()];
  unique(
    state.map((c) => c.componentId),
    "global component ID",
  );
  for (const record of evidence) {
    if (
      !entities.some(
        (e) =>
          e.markdownPath === record.file &&
          keys.get(record.entityId) === e.entityId,
      )
    )
      diagnostics.push({
        file: record.file,
        severity: "review",
        message: "Manifest path or identity mismatch: " + record.sourceId,
      });
  }
  const index = {
    schemaVersion: 1,
    hashes,
    entities,
    aliases: Object.fromEntries([...keys].filter(([k, v]) => k !== v)),
    versions,
    blocks,
    components: mechanics,
    relationships: [...edges.values()],
    diagnostics,
  };
  return { index, state, changes, planId: sha(JSON.stringify(changes)) };
}
