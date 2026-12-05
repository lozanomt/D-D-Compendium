import { id, sha, unique } from "./validation.ts";
import type { Candidate } from "./components.ts";
export interface Identity {
  componentId: string;
  blockId: string;
  kind: string;
  name: string;
  fingerprint: string;
  retired: boolean;
}
export function reconcile(
  blockId: string,
  candidates: Candidate[],
  state: Identity[],
) {
  unique(
    state.map((s) => s.componentId),
    "persisted component ID",
  );
  const prior = state.filter((s) => s.blockId === blockId && !s.retired),
    used = new Set<string>();
  const fingerprints = candidates.map((c) => sha(c.body));
  const selected = candidates.map((c, i) => {
    const fingerprint = fingerprints[i];
    const pool = prior.filter((s) => s.kind === c.kind);
    const exact = pool.filter(
      (s) => s.name === c.name && s.fingerprint === fingerprint,
    );
    const named = pool.filter((s) => s.name === c.name);
    const sameBody = pool.filter((s) => s.fingerprint === fingerprint);
    const matches = exact.length
      ? exact
      : named.length === 1 &&
          candidates.filter((x) => x.kind === c.kind && x.name === c.name)
            .length === 1
        ? named
        : sameBody;
    if (
      !c.explicit &&
      (matches.length > 1 || (!matches.length && named.length))
    )
      throw Error("Ambiguous component " + c.name);
    let componentId = c.explicit ?? matches[0]?.componentId;
    if (!componentId) {
      componentId = id("component", blockId, c.kind, c.name, fingerprint);
      if (state.some((s) => s.componentId === componentId))
        throw Error("Retired identity needs review: " + componentId);
    }
    if (
      used.has(componentId) ||
      state.some(
        (s) =>
          s.componentId === componentId && (s.blockId !== blockId || s.retired),
      )
    )
      throw Error("Component identity conflict " + componentId);
    used.add(componentId);
    return {
      componentId,
      blockId,
      kind: c.kind,
      name: c.name,
      fingerprint,
      retired: false,
    };
  });
  const unmatched = prior.filter((s) => !used.has(s.componentId));
  if (
    selected.some(
      (s) =>
        !prior.some((p) => p.componentId === s.componentId) &&
        unmatched.some((p) => p.kind === s.kind) &&
        !candidates.find((c) => c.explicit === s.componentId),
    )
  )
    throw Error("Possible component rename with changed text; review mapping");
  return {
    selected,
    state: [
      ...state.filter((s) => s.blockId !== blockId),
      ...prior
        .filter((s) => !used.has(s.componentId))
        .map((s) => ({ ...s, retired: true })),
      ...state.filter((s) => s.blockId === blockId && s.retired),
      ...selected,
    ],
  };
}
