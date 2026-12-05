import { resolve } from "./resolver.ts";
import type {
  Entity,
  SourceRegistry,
  SourceProfile,
  SourceVersion,
  ContentBlock,
} from "./schema.ts";
export function visibleEntries(
  index: {
    entities: Entity[];
    versions: SourceVersion[];
    blocks: ContentBlock[];
  },
  registry: SourceRegistry,
  profile: SourceProfile,
) {
  return index.entities.flatMap((entity) => {
    const versions = resolve(
      entity.entityId,
      index.versions,
      index.blocks,
      registry,
      profile,
    );
    return versions.length ? [{ entity, versions }] : [];
  });
}
