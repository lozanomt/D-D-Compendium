const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");

class Element {
  constructor(text="") { this.textContent=text; this.children=[]; }
  createEl(tag, options={}) { const el=new Element(options.text); el.tag=tag; this.children.push(el); return el; }
  createDiv(options) { return this.createEl("div",options); }
  prepend() {}
  addClass() {}
  replaceChildren() { this.children=[]; }
  addEventListener(type,listener) { this[type]=listener; }
}

test("installed plugin settings bulk-import all bundled content twice", async()=>{
  class Plugin {addSettingTab(tab){this.tab=tab;}}
  const pdf=fs.readFileSync(path.join(__dirname,"../../../Sources/5.5e/System Reference Document/SRD_CC_v5.2.1.pdf"));
  let publisherBytes=new Uint8Array([0]);
  const obsidian=new Proxy({Plugin,requestUrl:async({url})=>{
    assert.equal(url,"https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf");
    return {arrayBuffer:publisherBytes};
  }},{get:(target,key)=>target[key]||class {}});
  const module={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"main.js"),"utf8"),{
    module,exports:module.exports,require:name=>{assert.equal(name,"obsidian");return obsidian;},setTimeout,console,atob,TextEncoder,crypto:require("node:crypto").webcrypto
  });
  const files=new Map();
  const vault={
    getMarkdownFiles:()=>[...files.values()].filter(f=>f.extension==="md"),
    getAbstractFileByPath:p=>files.get(p),
    createFolder:async p=>{assert(!files.has(p));files.set(p,{path:p});},
    createBinary:async(p,data)=>{assert(data.byteLength>0);files.set(p,{path:p});},
    create:async(p,text)=>{
      assert(!files.has(p)); const file={path:p,extension:"md",basename:path.basename(p,".md"),text};
      files.set(p,file);return file;
    },
    read:async f=>f.text,
    process:async(f,update)=>{f.text=update(f.text);}
  };
  const plugin=new module.exports();
  plugin.app={vault,metadataCache:{getFileCache:()=>({})}};
  const legacy=await vault.create("Compendium/Spells/Level 3/Fireball.md","# Fireball\n\n## SRD 5.2.1\n\nSession notes");
  const other=await vault.create("Compendium/Spells/Level 1/Shield.md","# Shield\n\n## Campaign notes\nKeep this.");
  const tab={getSettingDefinitions(){return [{name:"Output folder"}];}};
  plugin.addSettingTab(tab);
  const [importRow, originalRow]=plugin.tab.getSettingDefinitions();
  assert.equal(importRow.name,"Import all accessible content");
  assert.equal(originalRow.name,"Output folder");
  const setting={controlEl:new Element(),descEl:new Element()};
  importRow.render(setting);
  const button=setting.controlEl.children[0];
  const status=setting.descEl.children[0];
  assert.equal(button.textContent,"Import all accessible content");
  await button.click();
  assert.match(status.textContent,/different release/);
  assert.equal(files.size,2);
  publisherBytes=pdf;
  const first=button.click();
  assert.equal(button.disabled,true);
  await button.click();
  await first;
  assert.match(status.textContent,/1306 notes created, 1 cards added, 0 updated, 0 already present, 1 need review/);
  const bedroll=files.get("Compendium/Items/Adventuring Gear/Bedroll.md");
  assert.match(bedroll.text,/> \[!player-character\]\n> ```dnd-compendium-entry/);
  for(const [file,id] of [["Compendium/Spells/Acid Arrow.md","spell-acid-arrow"],["Compendium/Creatures/Aboleth.md","creatures-aboleth"]]){
    const note=files.get(file).text;
    assert.ok(note.includes("> ```dnd-compendium-entry\n> "+id));
    assert.ok(!/github\.com|old man umby/i.test(note));
  }
  assert.match(bedroll.text,/\*\*Cost:\*\* 1 GP/);
  assert.match(bedroll.text,/SRD_CC_v5\.2\.1\.pdf#page=96/);
  assert.ok(!bedroll.text.includes("github.com"));
  assert.match(other.text,/Keep this\.[\s\S]+## SRD 5.2.1/);
  assert.equal(legacy.text,"# Fireball\n\n## SRD 5.2.1\n\nSession notes");
  assert(files.has("Compendium/Items/Armor/Shield.md"));
  const notes=vault.getMarkdownFiles();
  assert.ok(notes.every(file=>!file.text.includes("![[Sources/SRD Tables/")));
  const species=name=>notes.find(file=>file.path.endsWith("/Species/"+name+".md")).text;
  assert.match(species("Dragonborn"),/^> > #### Breath Weapon\n> >\n> > When you take/m);
  assert.match(species("Dragonborn"),/^> > #### Darkvision\n> >\n> > You have Darkvision/m);
  assert.match(files.get("Compendium/Creatures/Adult Black Dragon.md").text,/^> > #### Acid Breath \(Recharge 5–6\)\n> >\n> > Dexterity Saving Throw/m);
  assert.doesNotMatch(species("Human"),/Fiendish Legacies/);
  assert.match(species("Tiefling"),/Abyssal[\s\S]*Poison Spray/);
  assert.ok(notes.every(file=>!/^#{3,4} /m.test(file.text)));
  const before=vault.getMarkdownFiles().map(f=>f.text);
  await button.click();
  assert.deepEqual(vault.getMarkdownFiles().map(f=>f.text),before);
  assert.match(status.textContent,/1307 already present, 1 need review/);

  assert.equal(setting.controlEl.children.length,1);
  // Existing self-contained cards must render without a character or account session.
  const source="spell-toll-the-dead/ddb-27-14615\n"+["Necromancy Cantrip","**Casting Time:** Action",
    "**Range:** 60 feet","**Components:** V, S","**Duration:** Instantaneous",
    "Test spell effect.","Second paragraph."].join("\n\n");
  const moduleSource=fs.readFileSync(path.join(__dirname,"lib/compendium.js"),"utf8");
  const compendium={exports:{}};
  obsidian.MarkdownRenderer={render:async(app,markdown,el)=>el.createEl("p",{text:markdown})};
  vm.runInNewContext(moduleSource,{module:compendium,require:id=>id==="obsidian"?obsidian:[]});
  Element.prototype.createSpan=function(options){return this.createEl("span",options);};
  Element.prototype.querySelectorAll=()=>[];
  Element.prototype.remove=function(){assert.fail("Missing spell fields");};
  Object.defineProperty(Element.prototype,"childElementCount",{get(){return this.children.length;}});
  const root=new Element();
  await compendium.exports.renderEntry({},source,root,{addChild(){},sourcePath:"Compendium/Spells/Toll the Dead.md"});
  const [title,subtitle,stats,body]=root.children[0].children;
  assert.equal(title.textContent,"Toll the Dead");
  assert.match(subtitle.textContent,/Necromancy Cantrip.*Xanathar/);
  assert.equal(stats.children.length,4);
  assert.equal(body.children[0].textContent,"Spell effect");
  assert.equal(body.children[1].textContent,"Test spell effect.\n\nSecond paragraph.");
});
