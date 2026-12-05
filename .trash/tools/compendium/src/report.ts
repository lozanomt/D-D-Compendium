import type { build, Scope } from "./index-builder.ts";
export function report(
  result: ReturnType<typeof build>,
  details = false,
  scope: Scope = {},
) {
  const index = result.index;
  const pathMatches = (p: string) =>
    (!scope.file || scope.file === p) &&
    (!scope.directory ||
      p.startsWith(scope.directory.replace(/\/$/, "") + "/"));
  const entities = index.entities.filter(
    (e) =>
      pathMatches(e.markdownPath) &&
      (!scope.type || e.entityType === scope.type),
  );
  const ownerIds = new Set(entities.map((e) => e.entityId));
  const paths = new Set(entities.map((e) => e.markdownPath));
  const included = (p: string) =>
    pathMatches(p) && (!scope.type || paths.has(p));
  const versions = index.versions.filter((v) => ownerIds.has(v.entityId));
  const versionIds = new Set(versions.map((v) => v.versionId));
  const edges = index.relationships.filter((r) =>
    ownerIds.has(r.sourceEntityId),
  );
  return {
    scope,
    planId: result.planId,
    files: Object.keys(index.hashes).filter(included).length,
    entities: entities.length,
    versions: versions.length,
    blocks: index.blocks.filter((b) => versionIds.has(b.versionId)).length,
    components: index.components.filter((c) => versionIds.has(c.versionId))
      .length,
    relationships: edges.length,
    unresolvedRelationships: edges.filter((r) => !r.targetEntityId).length,
    proposedChanges: result.changes.length,
    diagnostics: index.diagnostics.filter((d) => included(d.file)),
    ...(details ? { changes: result.changes } : {}),
  };
}
