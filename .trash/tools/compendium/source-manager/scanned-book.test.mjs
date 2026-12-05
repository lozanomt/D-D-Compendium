import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { formatBook } from "./book-markdown.mjs";
import { planBook } from "./book-plan.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const src = JSON.parse(fs.readFileSync(path.join(root,"tools/compendium/config/sources.json")))
  .sources.find(s => s.sourceId === "phb-2024");
const fixture = JSON.parse(fs.readFileSync(new URL("./scan-reviews/af7ef9e97fb548ef01ad7366fd76e77dbcb8ee75b96ed6fc372d0aa40b18f5da.json",import.meta.url))).filter(r=>r.kind);
function checkCreature(book) {
  assert.match(book, /#### Beast of the Land/);
  assert.match(book, /\*\*AC\*\* 13 plus your Wisdom modifier/);
  assert.match(book, /\| Int \| 8 \| −1 \| −1 \|/);
  assert.match(book, /\*\*Beast’s Strike\.\*\* Melee Attack Roll:/);
  assert.match(book, /target takes an extra 1d6 damage/);
  assert.doesNotMatch(book, /Belsr oF THr Llruo/i);
}
test("printed creature fields, abilities and actions remain readable as Markdown", () => {
  const lines = fixture[0].lines.map((t,i) => ({
    t, s: i === 0 ? 16 : 10, y:i*10, audited:true, font:"OCRBody",
  }));
  checkCreature(formatBook({pages:[{page:126,lines}]},src,{},[]).toString());
});

// Supply the JSON emitted by extract_book.py to verify the real book without
// paying the cost of full-book optical recognition on every unit-test run.
test("real Handbook refresh reconstructs scanned pages and keeps corrected creature identities", {
  skip: !process.env.COMPENDIUM_PHB_LAYOUT,
}, () => {
  const layout = JSON.parse(fs.readFileSync(process.env.COMPENDIUM_PHB_LAYOUT));
  assert.equal(layout.pages.length,389);
  assert.equal(layout.opticalPages.length,388);
  assert.equal(layout.sections.filter(s=>s.depth===1).length,14);
  for (const record of fixture)
    assert.deepEqual(layout.cards.find(c=>c.name===record.name)?.lines, record.lines);
  const book = formatBook(layout,src,{},[]).toString();
  checkCreature(book);
  assert.ok(book.includes("In D&amp;D, the action takes place in the imaginations of the players"));
  assert.ok(book.includes("Imagination is a key ingredient of"));
  assert.ok(book.includes("**Jared (as Dungeon Master):**"));
  const plan = planBook(root,{mode:"refresh",sourceId:src.sourceId},layout,fs.readFileSync(path.join(root,src.pdfPath)));
  assert.deepEqual(plan.blocked,[]);
  const restricted = planBook(root,{mode:"refresh",sourceId:src.sourceId,reviewedScanOnly:true},layout,fs.readFileSync(path.join(root,src.pdfPath)));
  assert.deepEqual(restricted.blocked,[]);
  const accepted = new Set(fixture.flatMap(r=>[r.name,r.legacyGenerated?.name].filter(Boolean)).map(n=>"Compendium/Creatures/"+n+".md"));
  assert.ok(restricted.operations.every(o=>!o.path.startsWith("Compendium/") || accepted.has(o.path)));
  assert.ok(restricted.review.some(r=>r.title==="Scan review scope"));
  const manifest = JSON.parse(fs.readFileSync(path.join(root,src.manifestPath)));
  for (const r of fixture.filter(r=>r.legacyGenerated)) {
    const old = Object.values(manifest.book_import.cards).find(c=>c.name===r.legacyGenerated.name);
    if (!old) continue;
    assert.ok(plan.operations.some(o=>o.path===old.path && o.after===null && o.before===old.fileHash));
    const replacement=plan.operations.find(o=>o.path==="Compendium/Creatures/"+r.name+".md");
    assert.ok(replacement.bytes.toString().includes("entity_id: "+old.entityId));
    assert.ok(restricted.operations.some(o=>o.path===replacement.path && o.after===replacement.after));
  }
});
