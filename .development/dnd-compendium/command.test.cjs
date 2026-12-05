const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const {execFileSync} = require("node:child_process");

test("packaged Obsidian command preserves an annotated card, detects edits, and respects collisions", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"compendium-command-"));
  const dist = path.join(root,".obsidian/plugins/dnd-compendium");
  execFileSync(process.execPath,[path.join(__dirname,"build.cjs"),dist]);
  class TFile {constructor(name){this.path=name;}}
  const notices = [];
  class Notice {constructor(message){notices.push(message);}}
  const module = {exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(dist,"main.js"),"utf8"), {
    module, require(name){assert.equal(name,"obsidian");return {Plugin:class {}, TFile, Notice};}
  });
  const plugin = new module.exports();
  const absolute = name => path.join(root,name);
  const vault = {
    getMarkdownFiles(){return [];},
    getAbstractFileByPath(name){return fs.existsSync(absolute(name)) ? new TFile(name) : null;},
    read(file){return fs.readFileSync(absolute(file.path),"utf8");},
    createFolder(name){fs.mkdirSync(absolute(name));},
    create(name, text){fs.writeFileSync(absolute(name),text,{flag:"wx"});}
  };
  plugin.app={vault};
  let run;
  plugin.addCommand = command => {assert.equal(command.id,"import-srd-fireball");run=command.callback;};
  plugin.onload();
  await run();
  const note = absolute("Compendium/Spells/Fireball.md");
  const body = fs.readFileSync(note,"utf8");
  assert.match(body,/8d6 Fire damage on a failed save or half as much damage on a successful one/);
  assert.match(body,/1d6 for each spell slot level above 3/);
  assert.match(body,/pdf#page=131/);
  for (const [content,expected] of [[body+"\n## Session notes\nBalcony.\n","Already imported"],
    [body.replace("8d6","9d6"),"needs review"], ["My existing spell note","needs review"]]) {
    fs.writeFileSync(note,content);
    await run();
    assert.equal(fs.readFileSync(note,"utf8"),content);
    assert.ok(notices.at(-1).includes(expected));
  }
});
