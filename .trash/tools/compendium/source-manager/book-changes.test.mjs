import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  planBook,
  registryFile,
  profileFile,
  indexFile,
  identityFile,
} from "./book-plan.mjs";
import { transact } from "./book-worker.mjs";
import { build } from "../src/index-builder.ts";
import { id } from "../src/validation.ts";
import { sha } from "../src/validation.ts";
import { resolve } from "../src/resolver.ts";
import { JSDOM } from "jsdom";
import { createRequire } from "node:module";
import vm from "node:vm";
const sid = "srd-test",
  eid = "fixture-aboleth",
  file = "Compendium/Creatures/Aboleth.md";
const other = {
  sourceId: "other-book",
  installed: true,
  name: "Other Book",
  manifestPath: "Sources/Other/source-manifest.json",
  pdfPath: "Sources/Other/Other.pdf",
};
const v = id("version", eid, other.sourceId),
  bid = id("block", v, "card");
const initial = [
  "---",
  "entity_id: " + eid,
  "entity_type: creature",
  'source_ids: ["other-book"]',
  'source_versions: ["Other Book"]',
  "custom: keep",
  "---",
  "# Aboleth",
  "",
  "## Campaign Notes",
  "User notes.",
  "",
  "<!-- dnd:block:start",
  "block_id: " + bid,
  "version_id: " + v,
  "source_id: other-book",
  "type: statblock",
  "schema_version: 1",
  "-->",
  "## Other Book",
  "",
  "> [!statblock]",
  "> Other book mechanics.",
  "<!-- dnd:block:end -->",
  "",
].join("\r\n");
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "book-change-test-"));
  const write = (rel, val) => {
    const actual = path.join(root, rel);
    fs.mkdirSync(path.dirname(actual), { recursive: true });
    fs.writeFileSync(
      actual,
      typeof val === "string" ? val : JSON.stringify(val),
    );
  };
  write(file, initial);
  write(other.manifestPath, {
    source_id: other.sourceId,
    entities: [
      { entity_id: eid, entity: file.slice(0, -3), section: "Other Book" },
    ],
  });
  write(other.pdfPath, "fixture");
  write(registryFile, { schemaVersion: 1, sources: [other] });
  write(profileFile, {
    schemaVersion: 1,
    activeProfile: "test",
    profiles: {
      test: {
        displayMode: "all-enabled",
        sources: [{ sourceId: other.sourceId, enabled: true, priority: 1 }],
      },
    },
  });
  write(identityFile, { schemaVersion: 1, identities: [] });
  write(indexFile, build(root).index);
  return {
    root,
    write,
    read: (rel) => fs.readFileSync(path.join(root, rel), "utf8"),
  };
}
function layout(hp) {
  const lines = [
    "Aboleth",
    "Large Aberration",
    "AC 17 Initiative +7 (17)",
    "HP " + hp,
    "Speed 10 ft.",
  ];
  return {
    images: {},
    pages: [{ page: 1, lines: lines.map((t) => ({ t, s: 10 })), footer: [] }],
    cards: [{ name: "Aboleth", kind: "creature", pages: [1], lines }],
    review: [],
  };
}
const add = { mode: "add", sourceId: sid, name: "Test reference book" };
test("Remove dialog confirms once and uninstalls while preserving an edited note", async () => {
  const f=fixture();
  transact(f.root,planBook(f.root,add,layout("100"),Buffer.from("fixture pdf")));
  const registered=JSON.parse(f.read(registryFile)).sources.find(s=>s.sourceId===sid);
  const edited=f.read(file).replace("**HP:** 100","**HP:** 123");
  assert.notEqual(edited,f.read(file));
  f.write(file,edited);
  // The real worker runs in the disposable vault; only its executable code is shared.
  const {fileURLToPath}=await import("node:url");
  const workerDir=fileURLToPath(new URL("./",import.meta.url));
  const modRoot=path.join(f.root,"tools/compendium");
  fs.mkdirSync(path.join(modRoot,"source-manager"));
  for (const name of fs.readdirSync(workerDir).filter(n=>n.endsWith(".mjs") && !n.endsWith(".test.mjs")))
    fs.copyFileSync(path.join(workerDir,name),path.join(modRoot,"source-manager",name));
  for(const [name,target] of [["src",path.join(workerDir,"../src")],["node_modules",path.join(workerDir,"../node_modules")]]) {
    fs.symlinkSync(target,path.join(modRoot,name),"junction");
  }
  const dom=new JSDOM("<body></body>");
  let closed=false;
  class Modal {
    constructor(){this.contentEl=dom.window.document.body;}
    open(){this.onOpen();}
    close(){closed=true;this.onClose();}
  }
  const req=createRequire(import.meta.url), mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(new URL("./book-ui.cjs",import.meta.url),"utf8"),{
    module:mod,require:k=>k==="obsidian"?{Modal,Notice:class{}}:req(k),process,Buffer,
  });
  mod.exports.openBook({app:{vault:{adapter:{getBasePath:()=>f.root}}},plugin:{refreshOtherEditors:async()=>{}}},"remove",registered);
  const doc=dom.window.document;
  const wait=async predicate=>{
    const end=Date.now()+20000;
    while(!predicate() && Date.now()<end)await new Promise(r=>setTimeout(r,40));
    assert.ok(predicate(),doc.body.textContent);
  };
  const button=()=>[...doc.querySelectorAll("button")].find(b=>b.textContent==="Remove source");
  await wait(button);
  assert.ok(doc.body.textContent.includes(file));
  assert.equal(button().disabled,true);
  const confirm=[...doc.querySelectorAll("label")].find(l=>l.textContent.includes("Type "+sid)).querySelector("input");
  confirm.value=sid;
  confirm.dispatchEvent(new dom.window.Event("input"));
  assert.equal(button().disabled,false);
  button().click();
  await wait(()=>closed);
  assert.equal(f.read(file),edited);
  assert.equal(f.read(registered.pdfPath),"fixture pdf");
  assert.equal(JSON.parse(f.read(registryFile)).sources.find(s=>s.sourceId===sid).installed,false);
});
test("remove keeps the PDF in place for reinstall", () => {
  const f=fixture(), source=layout("100"), pdf=Buffer.from("original PDF");
  transact(f.root,planBook(f.root,add,source,pdf));
  const registered=JSON.parse(f.read(registryFile)).sources.find(s=>s.sourceId===sid);
  const removal=planBook(f.root,{...add,mode:"remove"},null,null);
  assert.ok(!removal.operations.some(o=>o.path===registered.pdfPath));
  transact(f.root,removal);
  const retained=fs.readFileSync(path.join(f.root,registered.pdfPath));
  assert.deepEqual(retained,pdf);
  assert.ok(!fs.existsSync(path.join(f.root,registered.documentPath)));
  const reinstall=planBook(f.root,{...add,mode:"refresh"},source,retained);
  assert.deepEqual(reinstall.blocked,[]);
  transact(f.root,reinstall);
  assert.ok(JSON.parse(f.read(registryFile)).sources.find(s=>s.sourceId===sid).installed);
  assert.ok(fs.existsSync(path.join(f.root,registered.documentPath)));
  assert.deepEqual(fs.readFileSync(path.join(f.root,registered.pdfPath)),pdf);
});
test("refresh links a hand-edited book and keeps ownership with the author", () => {
  const f=fixture(), pdf=Buffer.from("original PDF"), source=layout("100");
  transact(f.root,planBook(f.root,add,source,pdf));
  const registered=JSON.parse(f.read(registryFile)).sources.find(s=>s.sourceId===sid);
  const file=registered.documentPath, text=f.read(file)+"\r\nMy Aboleth observation.\r\n";
  f.write(file,text);
  const refresh={...add,mode:"refresh"};
  const p=planBook(f.root,refresh,source,pdf);
  assert.deepEqual(p.blocked,[]);
  assert.deepEqual(p.operations.map(o=>o.path),[file]);
  transact(f.root,p);
  assert.equal(f.read(file),text.replace("My Aboleth observation.","My [[Compendium/Creatures/Aboleth|Aboleth]] observation."));
  assert.deepEqual(planBook(f.root,refresh,source,pdf).operations,[]);
  assert(planBook(f.root,refresh,source,Buffer.from("different PDF")).blocked.length);
  assert(planBook(f.root,{...add,mode:"remove"},null,null).blocked.length);
});
test("refresh preserves and restores the accepted authored block with its original art and rules links", () => {
  const f = fixture(), pdf = Buffer.from("unchanged PDF"), source = layout("100");
  f.write(file, initial.replace("## Campaign Notes\r\nUser notes.\r\n", ""));
  transact(f.root, planBook(f.root, add, source, pdf));
  const generated = f.read(file), authored = generated.replace("**HP:** 100", "![[aboleth.png|320]]\r\n>\r\n> [[Hit Points|HP]] 100");
  const baseline = ".vault-backups/gate3-live-baseline-1795009469271/";
  f.write(baseline + file, authored);
  f.write(baseline + "baseline.json", {files:{[file]:sha(authored)}});
  const request = {...add, mode:"refresh"};
  f.write(file, authored);
  const retained = planBook(f.root, request, source, pdf);
  assert(!retained.operations.some(op => op.path === file));
  const src = JSON.parse(f.read(registryFile)).sources.find(s => s.sourceId === sid);
  transact(f.root, retained);
  assert(JSON.parse(f.read(src.manifestPath)).book_import.cards[eid].adopted);
  const before = authored.slice(0, authored.lastIndexOf("<!-- dnd:block:start"));
  const exact = authored.slice(before.length);
  f.write(file,before);
  const repair = planBook(f.root, request, source, pdf);
  assert(repair.operations.find(o => o.path === file).bytes.toString().endsWith(exact));
  transact(f.root,repair);
  assert.deepEqual(planBook(f.root, request, source, pdf).operations, []);
  // A vault without the pilot baseline can recover newly adopted authored cards.
  f.write(baseline + "baseline.json",{files:{}});
  const manifest = JSON.parse(f.read(src.manifestPath));
  delete manifest.book_import.cards[eid];
  f.write(src.manifestPath,manifest);
  transact(f.root,planBook(f.root,request,source,pdf));
  f.write(file,before);
  const fromRecovery = planBook(f.root,request,source,pdf);
  assert(fromRecovery.operations.find(o => o.path === file).bytes.toString().endsWith(exact));
});
test("refresh restores a fully deleted source block with or without a receipt and preserves uncertain text", () => {
  for (const keepReceipt of [true, false]) {
    const f = fixture(), pdf = Buffer.from("unchanged PDF"), source = layout("100");
    f.write(file, initial.replace("## Campaign Notes\r\nUser notes.\r\n", ""));
    transact(f.root, planBook(f.root, add, source, pdf));
    const registered = JSON.parse(f.read(registryFile)).sources.find(s => s.sourceId === sid);
    if (!keepReceipt) {
      const manifest = JSON.parse(f.read(registered.manifestPath));
      delete manifest.book_import.cards[eid];
      f.write(registered.manifestPath, manifest);
    }
    const complete = f.read(file);
    const remaining = complete.slice(0, complete.lastIndexOf("<!-- dnd:block:start"));
    const refresh = { ...add, mode: "refresh" };
    f.write(file, remaining+"Orphaned source mechanics.\n");
    const uncertain=planBook(f.root, refresh, source, pdf);
    assert(!uncertain.operations.some(op => op.path === file));
    assert(uncertain.review.some(r => r.title === "Aboleth"));
    f.write(file, remaining);
    const repair=planBook(f.root, refresh, source, pdf);
    assert.deepEqual(repair.blocked, []);
    assert(repair.operations.find(op=>op.path===file).bytes.toString().startsWith(remaining));
    transact(f.root, repair);
    assert.equal(f.read(file).split("source_id: "+sid).length,2);
    assert.deepEqual(planBook(f.root, refresh, source, pdf).operations, []);
  }
});
test("second source, revised PDF, stale plan rollback, independent mechanics and removal", () => {
  const f = fixture(),
    bytes = Buffer.from("test revision one"),
    before = f.read(file);
  const first = planBook(f.root, add, layout("100"), bytes);
  assert.deepEqual(first.blocked, []);
  transact(f.root, first);
  let state = JSON.parse(f.read(indexFile));
  const entity = state.entities.find((e) => e.entityId === eid);
  assert.deepEqual(entity.sourceIds, [other.sourceId, sid]);
  assert.equal(entity.metadata.custom, "keep");
  assert(f.read(file).includes("User notes."));
  const next = { ...add, mode: "refresh" },
    revisedPDF = Buffer.from("test revision two");
  const changed = planBook(f.root, next, layout("101"), revisedPDF);
  assert.deepEqual(changed.blocked, []);
  assert(changed.operations.some((op) => op.path === file));
  transact(f.root, changed);
  state = JSON.parse(f.read(indexFile));
  const selected = resolve(
    eid,
    state.versions,
    state.blocks,
    JSON.parse(f.read(registryFile)),
    {
      displayMode: "primary-only",
      sources: [
        { sourceId: other.sourceId, enabled: false, priority: 1 },
        { sourceId: sid, enabled: true, priority: 2 },
      ],
    },
  );
  assert.equal(selected.length, 1);
  assert(selected[0].blocks[0].raw.includes("**HP:** 101"));
  assert(!selected[0].blocks[0].raw.includes("Other book mechanics"));
  assert.deepEqual(
    state.versions.map((x) => x.versionId).sort(),
    [v, id("version", eid, sid)].sort(),
  );
  assert.deepEqual(
    planBook(f.root, next, layout("101"), revisedPDF).operations,
    [],
  );
  const removing = planBook(f.root, { ...add, mode: "remove" }, null, null);
  assert.deepEqual(removing.blocked, []);
  const original = f.read(file);
  f.write(file, original.replace("101", "user correction"));
  assert.throws(() => transact(f.root, removing), /Changed since review/);
  assert(f.read(file).includes("user correction"));
  f.write(file, original);
  const removed = transact(f.root, removing);
  assert(fs.existsSync(path.join(removed.recovery, "journal.json")));
  assert.equal(f.read(file).trimEnd(), before.trimEnd());
  assert.equal(JSON.parse(f.read(indexFile)).versions.length, 1);
});
test("refresh recreates a missing generated note and flags a relocated one", () => {
  const f=fixture(),pdf=Buffer.from("source");
  const source=layout("75");source.cards[0].name="Test Drake";source.cards[0].lines[0]="Test Drake";
  const target="Compendium/Creatures/Test Drake.md";
  transact(f.root,planBook(f.root,add,source,pdf));
  const original=f.read(target);
  fs.unlinkSync(path.join(f.root,target));
  const refresh={...add,mode:"refresh"};
  const replacement=planBook(f.root,refresh,source,pdf);
  assert.equal(replacement.operations.find(o=>o.path===target).bytes.toString(),original);
  transact(f.root,replacement);
  fs.renameSync(path.join(f.root,target),path.join(f.root,"Compendium/Creatures/Moved Drake.md"));
  const moved=planBook(f.root,refresh,source,pdf);
  assert(moved.review.some(r=>r.reason.includes("Location differs")));
  assert(!moved.operations.some(o=>o.path.startsWith("Compendium/")));
});
test("index failure after writing rolls the transaction back to original bytes", () => {
  const f=fixture(), oldNote=f.read(file), oldRegistry=f.read(registryFile);
  const p=planBook(f.root,add,layout("80"),Buffer.from("source"));
  const op=p.operations.find(o=>o.path===file);
  op.bytes=Buffer.from(op.bytes.toString().replace('source_ids: ["other-book","srd-test"]','source_ids: ["unregistered"]'));
  op.after=sha(op.bytes);
  assert.throws(()=>transact(f.root,p),/Unknown source/);
  assert.equal(f.read(file),oldNote);assert.equal(f.read(registryFile),oldRegistry);
  assert(!fs.existsSync(path.join(f.root,".compendium-migration.lock")));
});
