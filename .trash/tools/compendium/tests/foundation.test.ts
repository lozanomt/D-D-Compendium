import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registry } from "../src/source-manifests.ts";
import { build } from "../src/index-builder.ts";
import { apply, rollback } from "../src/migrate.ts";
import { resolve } from "../src/resolver.ts";
import { visibleEntries } from "../src/queries.ts";
import { parseBlocks } from "../src/blocks.ts";
import { frontmatter } from "../src/frontmatter.ts";
import { components } from "../src/components.ts";
import { reconcile } from "../src/identity.ts";
import { verify } from "../src/preservation.ts";
import { sha } from "../src/validation.ts";
import type { SourceProfile } from "../src/schema.ts";
const note = "Compendium/Fixture.md",
  mm = "mm-2025",
  srd = "srd-5.2.1";
function fixture(t: { after: (f: () => void) => void }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "compendium-fixture-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function put(file: string, data: string) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  let body =
    "\uFEFF---\nentity_id: fixture\nentity_type: creature\nmerged_entity_ids: [old-id]\nsource_ids: [mm-2025, srd-5.2.1]\nsource_versions: [Monster Manual, SRD 5.2.1]\nreview_status: pending\nother: {nested: [one, two]}\n---\n# Fixture\n";
  for (const s of registry.sources) {
    const included = [mm, srd].includes(s.sourceId);
    const heading = s.sourceId === srd ? "SRD 5.2.1" : s.name;
    put(
      s.manifestPath,
      JSON.stringify({
        source_id: s.sourceId,
        entities: included
          ? [
              {
                entity_id: "old-id",
                entity: note.slice(0, -3),
                section: heading,
              },
            ]
          : [],
      }),
    );
    if (included)
      body +=
        "\n## " +
        heading +
        "\n\n> [!statblock]\n> **HP:** " +
        (s.sourceId === mm ? "22" : "17") +
        "\n> #### Actions\n> ***Flash.*** See [[old-id]] and [[Unknown]].\n> **Source:** [[" +
        path.basename(s.pdfPath) +
        "#page=1|book]]\n";
  }
  put(
    note,
    (body + "\n## Source References\nCafé 🎲\n").replaceAll("\n", "\r\n"),
  );
  put("Compendium/PC.md", "> [!PLAYER CHARACTER]-");
  return { root, put, read: () => fs.readFileSync(path.join(root, note)) };
}
const marker = (block = "b", version = "v", source = mm, kind = "statblock") =>
  "<!-- dnd:block:start\nblock_id: " +
  block +
  "\nversion_id: " +
  version +
  "\nsource_id: " +
  source +
  "\ntype: " +
  kind +
  "\nschema_version: 1\n-->\n";
const end = "<!-- dnd:block:end -->\n";
test("markers preserve source bodies, ignore fences and reject invalid structure", () => {
  const raw = "> [!info]\r\n> ### Spell\r\n";
  const text =
    "~~~md\n" +
    end +
    "~~~\n" +
    marker() +
    raw +
    end +
    "neutral\n" +
    marker("c") +
    "more\n" +
    end;
  assert.deepEqual(
    parseBlocks(text).map((b) => b.raw),
    [raw, "more\n"],
  );
  for (const invalid of [
    end,
    marker(),
    marker() + marker("c") + end + end,
    marker() + end + marker() + end,
    marker() + end + marker("b2", "v", srd) + end,
    marker().replace("block_id: b", "block_id: b\nblock_id: q") + end,
    marker().replace("type: statblock", "") + end,
    marker().replace("version: 1", "version: 2") + end,
  ])
    assert.throws(() => parseBlocks(invalid));
});
test("fixture dry-run, apply, validation, idempotency, rollback and byte preservation", (t) => {
  const f = fixture(t),
    original = f.read();
  const baseline = build(f.root);
  assert.equal(baseline.changes.length, 1);
  assert.deepEqual(f.read(), original);
  assert.deepEqual(baseline.index.aliases, { "old-id": "fixture" });
  assert.equal(baseline.index.entities.length, 1);
  assert.equal(baseline.index.blocks.length, 2);
  assert.equal(
    baseline.index.relationships.filter((r) => r.targetEntityId === "fixture")
      .length,
    2,
  );
  assert.equal(
    baseline.index.relationships.filter((r) => !r.targetEntityId).length,
    2,
  );
  assert.ok(
    baseline.index.blocks.every((b) => !b.raw.includes("Source References")),
  );
  for (const scope of [
    { type: "item" },
    { file: "Compendium/PC.md" },
    { directory: "Sources" },
  ])
    assert.equal(build(f.root, [], scope).changes.length, 0);
  assert.throws(() => apply(f.root, {}, "unapproved"));
  const result = apply(f.root, {}, baseline.planId);
  assert.equal(result.changed, 1);
  t.after(() => fs.rmSync(result.recovery!, { recursive: true, force: true }));
  assert.deepEqual(
    frontmatter(f.read().toString()).metadata,
    frontmatter(original.toString()).metadata,
  );
  assert.equal(sha(f.read()), baseline.changes[0].after);
  const second = build(f.root, baseline.state);
  assert.deepEqual(second.state, baseline.state);
  assert.deepEqual(second.index.components, baseline.index.components);
  assert.deepEqual(second.changes, []);
  assert.equal(apply(f.root, {}, second.planId).changed, 0);
  fs.appendFileSync(path.join(f.root, note), "edit");
  assert.throws(() => rollback(f.root, result.recovery!));
  fs.truncateSync(path.join(f.root, note), f.read().length - 4);
  rollback(f.root, result.recovery!);
  assert.deepEqual(f.read(), original);
  assert.throws(() => verify(original, Buffer.from("unexpected"), []));
  assert.throws(
    () =>
      apply(path.resolve(import.meta.dirname, "../../.."), {}, baseline.planId),
    /isolated fixture/,
  );
});
test("source profiles resolve whole versions without writing, with stable per-source tie break", (t) => {
  const f = fixture(t),
    original = f.read(),
    { index: i } = build(f.root);
  const profile: SourceProfile = {
    displayMode: "all-enabled",
    sources: [
      { sourceId: mm, enabled: true, priority: 1 },
      { sourceId: srd, enabled: true, priority: 2 },
    ],
  };
  const selected = () =>
    resolve("fixture", i.versions, i.blocks, registry, profile);
  assert.deepEqual(
    selected().map((v) => v.version.sourceId),
    [mm, srd],
  );
  profile.displayMode = "primary-only";
  assert.match(selected()[0].blocks[0].raw, /HP:\*\* 22/);
  profile.sources.reverse();
  profile.sources[0].priority = 1;
  profile.sources[1].priority = 2;
  assert.match(selected()[0].blocks[0].raw, /HP:\*\* 17/);
  profile.sources[0].enabled = false;
  assert.equal(selected()[0].version.sourceId, mm);
  profile.sources[1].enabled = false;
  assert.deepEqual(visibleEntries(i, registry, profile), []);
  profile.sources[0].enabled = true;
  assert.equal(selected()[0].version.sourceId, srd);
  profile.sources[1].priority = 1;
  assert.throws(selected, /priority/);
  profile.sources[1].priority = 2;
  profile.sources[0].sourceId = "unknown";
  assert.throws(selected, /Invalid profile/);
  profile.sources[0].sourceId = srd;
  const extra = {
    entityId: "fixture",
    sourceId: srd,
    versionId: "a",
    blockIds: [],
  };
  assert.equal(
    resolve("fixture", [...i.versions, extra], i.blocks, registry, profile)[0]
      .version.versionId,
    "a",
  );
  assert.deepEqual(f.read(), original);
});
test("component reconciliation retains IDs through reorder and rename, retires removed IDs and rejects ambiguous duplicates", () => {
  const c = (name: string, body: string, explicit?: string) => ({
    kind: "action",
    name,
    body,
    raw: body,
    explicit,
  });
  const first = reconcile("b", [c("Hit", "1"), c("Hit", "2")], []);
  const second = reconcile("b", [c("Hit", "2"), c("Smite", "1")], first.state);
  assert.deepEqual(
    second.selected.map((s) => s.componentId),
    first.selected.map((s) => s.componentId).reverse(),
  );
  const removed = reconcile("b", [c("Smite", "1")], second.state);
  assert.ok(removed.state.some((s) => s.retired));
  assert.throws(() => reconcile("b", [c("Hit", "1"), c("Hit", "1")], []));
  assert.equal(
    reconcile("b", [c("Hit", "1", "explicit")], []).selected[0].componentId,
    "explicit",
  );
});
test("partial extraction keeps raw text and fields for spell, item and creature formats", () => {
  const raw =
    "> **Casting Time:** Action\n> **Weight:** 2 lb.\n> | **Dex** | 12 | +1 | +3 |\n> #### Bonus Actions\n> ***Shift.*** Move.\n> #### Reactions\n> ***Catch.*** Hold.\n> #### Legendary Actions\n> ***Blink.*** Vanish.\n> Unstructured prose\n";
  const b = parseBlocks(marker() + raw + end)[0],
    p = components(b);
  assert.equal(p.raw, raw);
  assert.equal(p.status, "partial");
  assert.deepEqual(
    p.value.map((c) => c.name),
    ["Casting Time", "Weight", "Dex", "Shift", "Catch", "Blink"],
  );
  assert.equal(p.value[3].kind, "bonus actions");
});
test("a failed second replacement restores the first fixture file", (t) => {
  const f = fixture(t),
    original = f.read(),
    other = "Compendium/Second.md";
  f.put(
    other,
    original
      .toString()
      .replace("entity_id: fixture", "entity_id: second")
      .replace("merged_entity_ids: [old-id]", "merged_entity_ids: []"),
  );
  for (const s of registry.sources) {
    const target = path.join(f.root, s.manifestPath),
      m = JSON.parse(fs.readFileSync(target, "utf8"));
    if (m.entities.length)
      m.entities.push({
        ...m.entities[0],
        entity: "Compendium/Second",
        entity_id: "second",
      });
    fs.writeFileSync(target, JSON.stringify(m));
  }
  const second = fs.readFileSync(path.join(f.root, other)),
    p = build(f.root);
  assert.equal(p.changes.length, 2);
  const rename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (to === path.join(f.root, other)) throw Error("injected failure");
      rename(from, to);
    };
    assert.throws(() => apply(f.root, {}, p.planId), /injected failure/);
  } finally {
    fs.renameSync = rename;
  }
  assert.deepEqual(f.read(), original);
  assert.deepEqual(fs.readFileSync(path.join(f.root, other)), second);
});
test("lore and tables follow their whole version and disabled sources drop out of navigation", () => {
  const blocks = parseBlocks(
    marker("l", "v", mm, "lore") +
      "Lore\n" +
      end +
      marker("t", "v", mm, "table") +
      "Table\n" +
      end,
  );
  const versions = [
    { versionId: "v", entityId: "e", sourceId: mm, blockIds: ["l", "t"] },
  ];
  const profile: SourceProfile = {
    displayMode: "primary-only",
    sources: [{ sourceId: mm, priority: 1, enabled: true }],
  };
  assert.deepEqual(
    resolve("e", versions, blocks, registry, profile)[0].blocks.map(
      (b) => b.type,
    ),
    ["lore", "table"],
  );
  profile.sources[0].enabled = false;
  assert.deepEqual(resolve("e", versions, blocks, registry, profile), []);
  assert.throws(() =>
    resolve(
      "e",
      [{ ...versions[0], sourceId: "missing" }],
      blocks,
      registry,
      profile,
    ),
  );
});
test("invalid YAML and inconsistent manifest evidence cannot authorize an edit", (t) => {
  assert.throws(() => frontmatter("---\na: [\n---\n"));
  assert.throws(() => frontmatter("---\na: 1\na: 2\n---\n"));
  const f = fixture(t);
  f.put(
    note,
    f
      .read()
      .toString()
      .replace("Monster Manual.pdf#page=1", "Other.pdf#page=1"),
  );
  const result = build(f.root);
  assert.equal(result.changes.length, 0);
  assert.ok(
    result.index.diagnostics.some((d) =>
      d.message.includes("Ambiguous ownership"),
    ),
  );
});
