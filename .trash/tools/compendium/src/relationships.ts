import { id } from "./validation.ts";
import { lines } from "./blocks.ts";
import type { Entity, ContentBlock, EntityRelationship } from "./schema.ts";
export function relationships(
  entity: Entity,
  block: ContentBlock,
  lookup: Map<string, string[]>,
  componentRows = new Map<string, string>(),
) {
  const found = new Map<string, EntityRelationship>();
  for (const row of lines(block.raw)) {
    if (row.code) continue;
    for (const link of row.text.matchAll(/(!?)\[\[([^#|\]]+)(?:[^\]]*)\]\]/g)) {
      const target = link[2].replace(/\.md$/i, "");
      if (link[1] || /\.pdf$/i.test(target)) continue;
      const matches = lookup.get(target) ?? [];
      const targetEntityId = matches.length === 1 ? matches[0] : undefined;
      const sourceComponentId = componentRows.get(row.text);
      const relationshipType = /(?:^|\/)Conditions\//.test(target)
          ? "references-condition"
          : /(?:^|\/)Spells\//.test(target)
            ? "references-spell"
            : "references",
        key = id(
          "relationship",
          entity.entityId,
          block.versionId,
          relationshipType,
          sourceComponentId ?? "",
          targetEntityId ?? target,
        );
      found.set(key, {
        relationshipId: key,
        sourceEntityId: entity.entityId,
        targetEntityId,
        relationshipType,
        sourceVersionId: block.versionId,
        sourceComponentId,
        metadata: {
          target,
          rawMarkdown: link[0],
          blockId: block.blockId,
          status: targetEntityId
            ? "resolved"
            : matches.length
              ? "ambiguous"
              : "unresolved",
        },
      });
    }
  }
  return [...found.values()];
}
