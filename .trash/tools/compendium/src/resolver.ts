import type {
  SourceRegistry,
  SourceProfile,
  SourceVersion,
  ContentBlock,
} from "./schema.ts";
import { unique } from "./validation.ts";
import profiles from "../config/profiles.json" with { type: "json" };
export function namedProfile(
  name: string = profiles.activeProfile,
): SourceProfile {
  const entry = Object.entries(profiles.profiles).find(
    ([key]) => key === name,
  )?.[1];
  if (
    !entry ||
    profiles.schemaVersion !== 1 ||
    !["primary-only", "all-enabled"].includes(entry.displayMode)
  )
    throw Error("Unknown or invalid profile " + name);
  return structuredClone(entry) as SourceProfile;
}
export function resolve(
  entityId: string,
  versions: SourceVersion[],
  blocks: ContentBlock[],
  registry: SourceRegistry,
  profile: SourceProfile,
) {
  const known = new Map(registry.sources.map((s) => [s.sourceId, s]));
  unique(
    profile.sources.map((s) => s.sourceId),
    "profile source",
  );
  unique(
    profile.sources.map((s) => String(s.priority)),
    "source priority",
  );
  if (!["all-enabled", "primary-only"].includes(profile.displayMode))
    throw Error("Unknown display mode");
  const rank = new Map<string, number>();
  for (const s of profile.sources) {
    if (
      !known.has(s.sourceId) ||
      !Number.isSafeInteger(s.priority) ||
      s.priority < 1 ||
      typeof s.enabled !== "boolean"
    )
      throw Error("Invalid profile setting " + s.sourceId);
    if (s.enabled && known.get(s.sourceId)?.installed)
      rank.set(s.sourceId, s.priority);
  }
  const owned = versions.filter((v) => v.entityId === entityId);
  for (const v of owned)
    if (!known.has(v.sourceId))
      throw Error("Unknown version source " + v.sourceId);
  const visible = owned
    .filter((v) => rank.has(v.sourceId))
    .sort(
      (a, b) =>
        rank.get(a.sourceId)! - rank.get(b.sourceId)! ||
        (a.versionId < b.versionId ? -1 : 1),
    );
  return (
    profile.displayMode === "primary-only" ? visible.slice(0, 1) : visible
  ).map((version) => ({
    version,
    blocks: version.blockIds.map((id) => {
      const b = blocks.find((x) => x.blockId === id);
      if (
        !b ||
        b.versionId !== version.versionId ||
        b.sourceId !== version.sourceId
      )
        throw Error("Block ownership conflict " + id);
      return b;
    }),
  }));
}
