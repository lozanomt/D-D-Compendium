import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { run, transact } from "./book-worker.mjs";
import {
  planBook,
  indexFile,
  identityFile,
  registryFile,
  profileFile,
} from "./book-plan.mjs";
import { sha, id } from "../src/validation.ts";
import { build } from "../src/index-builder.ts";
const project = fileURLToPath(new URL("../../../", import.meta.url));
const pdfPath = path.join(
  project,
  "Sources/5.5e/System Reference Document/SRD_CC_v5.2.1.pdf",
);
function vault() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "srd-import-test-"));
  const write = (p, s) => {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), s);
  };
  const read = (p) => fs.readFileSync(path.join(root, p));
  fs.mkdirSync(path.join(root, "Compendium"));
  write(registryFile, JSON.stringify({ schemaVersion: 1, sources: [] }));
  write(
    profileFile,
    JSON.stringify({
      schemaVersion: 1,
      activeProfile: "test",
      profiles: { test: { displayMode: "all-enabled", sources: [] } },
    }),
  );
  write(identityFile, JSON.stringify({ schemaVersion: 1, identities: [] }));
  write(indexFile, JSON.stringify(build(root).index));
  return { root, read, write };
}
test("real SRD: discover without notes, install, refresh, protect hand edits, remove and retain shared content", () => {
  const v = vault(),
    q = {
      mode: "add",
      sourceId: "srd-5.2.1",
      name: "System Reference Document",
      file: pdfPath,
    };
  const originalPDF = sha(fs.readFileSync(pdfPath));
  const start = run(v.root, q);
  assert.equal(start.pages, 364);
  assert(start.candidates > 700);
  assert.deepEqual(start.blocked, []);
  const stage = path.join(os.tmpdir(), start.token),
    layout = JSON.parse(fs.readFileSync(path.join(stage, "layout.json"))),
    pdf = fs.readFileSync(pdfPath);
  const a = layout.cards.find((c) => c.name === "Aboleth");
  const telekinesis = layout.cards.filter(c => c.name === "Telekinesis" && c.kind === "spell");
  assert.equal(new Set(layout.cards.filter(c=>c.kind==="class").map(c=>c.name)).size,12);
  assert.equal(new Set(layout.cards.filter(c=>c.kind==="subclass").map(c=>c.parent)).size,12);
  assert.equal(telekinesis.length, 1);
  assert.equal(telekinesis[0].level, 5);
  assert.deepEqual(telekinesis[0].pages, [167,168]);
  assert(!telekinesis[0].lines.some(line => /the glyph|Telepathic Bond/i.test(line)));
  assert.deepEqual(a.pages, [258]);
  assert(a.lines.join(" ").includes("Psychic Drain"));
  assert(
    layout.cards.find((c) => c.name === "Acid Splash" && c.pages[0] === 107),
  );
  assert(
    layout.cards.find((c) => c.name === "Vorpal Sword" && c.pages[0] === 250),
  );
  assert(
    layout.cards.find((c) => c.name === "Longsword" && c.kind === "weapon"),
  );
  assert(
    layout.cards.find((c) => c.name === "Plate Armor" && c.parent === "Heavy"),
  );
  const reviewed = vault(),
    note = "Compendium/Creatures/Aboleth.md";
  const neutral =
    "---\nentity_id: fixture-aboleth\nentity_type: creature\nsource_ids: []\nsource_versions: []\ncustom: preserve\n---\n# Aboleth\n\n## Campaign Notes\nKeep these notes.\n";
  reviewed.write(note, neutral);
  const shared = planBook(reviewed.root, q, layout, pdf),
    fresh = planBook(v.root, q, layout, pdf);
  assert.equal(
    shared.operations.filter((o) => o.path.startsWith("Compendium/")).length,
    fresh.operations.filter((o) => o.path.startsWith("Compendium/")).length,
  );
  assert(
    shared.operations
      .find((o) => o.path === note)
      .bytes.toString()
      .includes(neutral.split("---\n").at(-1)),
  );
  const changed = run(v.root, { token: start.token, approve: start.digest });
  assert(changed.recovery);
  const idx = JSON.parse(v.read(indexFile));
  const registeredBook = JSON.parse(v.read(registryFile)).sources.find(s => s.sourceId === q.sourceId);
  const book = v.read(registeredBook.documentPath).toString();
  const receipts=Object.values(JSON.parse(v.read(registeredBook.manifestPath)).book_import.cards);
  const anchors=new Map();
  for(const line of book.split("\n")){
    const m=line.match(/ \^(version-[a-f0-9]+)$/);
    if(m){assert(!anchors.has(m[1]),"Repeated source anchor "+m[1]);anchors.set(m[1],line);}
  }
  for(const r of receipts){
    const version=id("version",r.entityId,q.sourceId), reference=anchors.get(version);
    assert(reference?.includes(r.path.replace(/\.md$/,"")+"|"),r.path);
    assert(reference.includes(registeredBook.pdfPath+"#page="));
    assert(v.read(r.path).includes("#^"+version+"|"),r.path);
  }
  for(const [kind,folder] of Object.entries({
    background:"Character Options/Backgrounds", species:"Character Options/Species",class:"Character Options/Classes",
    subclass:"Character Options/Classes",feat:"Character Options/Feats",creature:"Creatures",gear:"Items/Adventuring Gear",
    pack:"Items/Gear Packs",tool:"Items/Tools",poison:"Items/Poison",armor:"Items/Armor",weapon:"Items/Weapons",
    item:"Items/Magic Items",rule:"Rules/Common Terms",trap:"Rules/Traps",spell:"Spells"
  })){
    const receipt=receipts.find(r=>r.kind===kind && r.path.startsWith("Compendium/"+folder+"/"));
    assert(receipt,kind);
    const vid=id("version",receipt.entityId,q.sourceId);
    assert(v.read(receipt.path).includes(registeredBook.documentPath.replace(/\.md$/,"")+"#^"+vid+"|"),receipt.path);
    const lines=book.split("\n").filter(l=>l.endsWith(" ^"+vid));
    assert.equal(lines.length,1,receipt.path);
    assert(lines[0].includes(receipt.path.replace(/\.md$/,"")+"|"));
    assert(lines[0].includes(registeredBook.pdfPath+"#page="));
  }
  assert(layout.cards.some(c=>c.kind==="weapon" && c.name==="Heavy Crossbow" && c.lines.some(l=>l.includes("Two-Handed"))));
  const visible = book.replace(/\[\[Compendium\/[^\]]*?\\?\|([^\]]+)\]\]/g, "$1");
  for (const chapter of layout.sections.filter(s => s.depth === 1))
    assert(book.includes("\n## " + chapter.title + "\n"), chapter.title);
  assert.doesNotMatch(book, /^## Page \d+$/m);
  assert.match(book, /content in this document in any manner/);
  assert.match(visible, /\| Longsword \| 1d8 Slashing \| Versatile \(1d10\) \| Sap \| 3 lb\. \| 15 GP \|/);
  assert.match(visible, /\| Heavy Crossbow \|[^|\n]+\|[^|\n]*Two-Handed \| Push \| 18 lb\. \| 50 GP \|/);
  assert(book.includes("[[Compendium/Spells/Level 3/Fireball\\|Fireball]]"));
  assert(book.includes("cast [[Compendium/Spells/Level 5/Telekinesis|Telekinesis]] from it"));
  assert(v.read("Compendium/Spells/Level 5/Telekinesis.md").includes("Casting Time:"));
  assert.match(book, /\[\[Compendium\/Creatures\/Aboleth\|Aboleth\]\]/);
  assert.match(visible, /\*\*Casting Time:\*\* Action\n\n\*\*Range:\*\* 60 feet/);
  assert(book.indexOf("\n## Playing the Game\n") < book.indexOf("\n## Contents\n"));
  assert.match(book, /\[\[#Aboleth\|Aboleth\]\]/);
  assert(book.includes(registeredBook.pdfPath + "#page=258|p. 258"));
  assert(idx.entities.length > 700);
  const ab = idx.entities.find((e) => e.name === "Aboleth");
  assert.equal(ab.markdownPath, note);
  const b = idx.blocks.find(
    (b) => b.versionId === id("version", ab.entityId, q.sourceId),
  );
  assert(b?.raw.includes("[!statblock]"));
  assert(b.raw.includes("| **Str** | 21 | +5 | +5 |"));
  assert(b.raw.includes("#### Legendary Actions"));
  assert(b.raw.includes("> *Large Aberration, Lawful Evil*\n>\n"));
  assert(b.raw.includes("can choose to succeed instead."));
  assert(b.raw.includes("[[Grappled|Grappled]]"));
  assert(!b.raw.includes("suc-  \n"));
  assert.match(b.raw, /\n>\n> \*\*\*Eldritch Restoration/);
  const refresh = { ...q, mode: "refresh" };
  const again = planBook(v.root, refresh, layout, pdf);
  assert.deepEqual(
    again.operations.map((o) => o.path),
    [],
  );
  assert.deepEqual(again.blocked, []);
  const repeated = run(v.root, {
    ...q,
    sourceId: "second-guess",
    name: "Same PDF selected again",
  });
  assert.equal(repeated.sourceId, q.sourceId);
  assert.equal(repeated.candidates, start.candidates);
  assert.deepEqual(repeated.changes, []);
  run(v.root, {
    token: repeated.token,
    approve: repeated.digest,
    discard: true,
  });
  const pristine = v.read(note).toString();
  v.write(note, pristine.replace("Psychic Drain", "Custom Drain"));
  const edited = planBook(v.root, refresh, layout, pdf);
  assert(
    edited.review.some(
      (r) => r.title === "Aboleth" && r.reason.includes("edited"),
    ),
  );
  assert(planBook(v.root, { ...q, mode: "remove" }, null, null).blocked.length);
  v.write(note, pristine + "\n## Campaign Notes\nKeep my new notes.\n");
  const removal = planBook(v.root, { ...q, mode: "remove" }, null, null);
  assert.deepEqual(removal.blocked, []);
  transact(v.root, removal);
  assert(v.read(note).includes("Keep my new notes."));
  assert(!v.read(note).includes("Psychic Drain"));
  assert(
    !fs.existsSync(
      path.join(v.root, "Compendium/Spells/Cantrip/Acid Splash.md"),
    ),
  );
  assert.equal(sha(v.read(registeredBook.pdfPath)), originalPDF);
  assert.equal(sha(fs.readFileSync(pdfPath)), originalPDF);
  console.log(
    JSON.stringify({
      testVault: v.root,
      pages: start.pages,
      candidates: start.candidates,
      created: idx.entities.length,
      review: start.review.length,
      installedChanges: changed.changed,
      refreshChanges: again.operations.length,
      removeChanges: removal.operations.length,
    }),
  );
});
