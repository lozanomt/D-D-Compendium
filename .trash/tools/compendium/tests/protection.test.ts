import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { character, policy } from "../src/protection.ts";
test("character spellings, folding, quoting, importer fences and metadata", () => {
  for (const flag of ["", "+", "-"])
    for (const name of ["PLAYER-CHARACTER", "Player Character"])
      assert.ok(character("> [!" + name + "]" + flag));
  assert.ok(character("> ~~~dnd-player-character"));
  assert.ok(character("tags:\n  - player-character"));
  assert.equal(character("> [!statblock]"), false);
});
test("discovery excludes configured output, characters, assets and shared presentation", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "compendium-policy-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [p, s] of Object.entries({
    ".obsidian/plugins/dndbeyond-importer-custom/data.json":
      '{"outputFolder":"Compendium/Imported"}',
    "Compendium/Imported/a.md": "data",
    "Compendium/asset.png": "image",
    "Compendium/pc.md": "> [!player character]-\n> ![[Sheet art]]",
    "Compendium/Sheet art.md": "embedded data",
    "Compendium/ok.md": "ok",
  })) {
    const file = path.join(root, p);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, s);
  }
  fs.symlinkSync(
    path.join(root, "Compendium/Imported"),
    path.join(root, "Compendium/Junction"),
    "junction",
  );
  const guard = policy(root);
  assert.equal(guard.eligible("Compendium/Junction/a.md"), false);
  assert.deepEqual(guard.discover(), ["Compendium/ok.md"]);
  for (const p of [
    "Characters/new.md",
    "Sources/a.md",
    ".obsidian/snippets/dnd-2024-book.css",
    ".obsidian/appearance.json",
  ])
    assert.equal(guard.eligible(p), false);
  assert.throws(() => guard.eligible("../escape.md"));
});
