import test from "node:test";
import assert from "node:assert/strict";
import {bookTargets,linkBookMentions} from "./book-mentions.mjs";

test("book references preserve prose, table syntax and pre-existing Markdown",()=>{
  const records=["Telekinesis","Ring of Telekinesis","Slow","Slow"].map((name,i)=>({
    entity_id:"e"+i, entity:"Compendium/"+i+"/"+name, source_heading:name
  }));
  const entities=records.map(r=>({entityId:r.entity_id,markdownPath:r.entity+".md"}));
  const targets=bookTargets(records,entities,{}), spell=records[0].entity, ring=records[1].entity;
  const before=["---","title: Telekinesis","---","## Telekinesis",
    "Cast telekinesis from a Ring of Telekinesis. Slow and Telekinesisphere.",
    "| Telekinesis |","[[Telekinesis]] ![[Telekinesis.png]] [Telekinesis](url) \x60Telekinesis\x60",
    "~~~","Telekinesis","~~~","<!-- Telekinesis -->"].join("\r\n");
  const linked=linkBookMentions(before,targets);
  assert.equal(linked,before.replace("Cast telekinesis from a Ring of Telekinesis",
    "Cast [["+spell+"|telekinesis]] from a [["+ring+"|Ring of Telekinesis]]")
    .replace("| Telekinesis |","| [["+spell+"\\|Telekinesis]] |"));
  assert.equal(linkBookMentions(linked,targets),linked);
  const reversed = bookTargets(records.toReversed(),entities.toReversed(),{});
  assert.equal(linkBookMentions(before,reversed),linked);
  const planned = Object.fromEntries(entities.map(e=>[e.entityId,{path:e.markdownPath}]));
  assert.equal(linkBookMentions(before,bookTargets(records,[],{},planned)),linked);
  const conflict = {...entities[0],markdownPath:"Compendium/Other/Telekinesis.md"};
  for(const candidates of [[...entities,conflict],[conflict,...entities]])
    assert.equal(linkBookMentions("cast Telekinesis", bookTargets(records,candidates,{},planned)), "cast Telekinesis");
});
