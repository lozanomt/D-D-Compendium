"use strict";
const entries = require("./srd-catalog");
const attribution = 'This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.';
const states = new WeakMap();

function filename(name) {
  return name.replace(/[\\/:*?"<>|\[\]#^]/g, " ").replace(/\s+/g," ").trim().replace(/[. ]+$/, "");
}
function nameKey(folder, name) {
  const kind = folder.startsWith("Items/") && !folder.startsWith("Items/Magic Items") ? "Items" : folder;
  return kind + "/" + filename(name).toLowerCase().replace(/[’‘]/g,"'");
}
function fileKind(path) {
  const parts = path.split("/");
  if (parts[0] !== "Compendium") return "";
  if (parts[1] === "Items" || parts[1] === "Character Options") return parts.slice(1,3).join("/");
  return parts[1];
}
function makeIndex(app) {
  const index = new Map();
  function add(key,file) {
    if (!index.has(key)) index.set(key,new Set());
    index.get(key).add(file);
  }
  for (const file of app.vault.getMarkdownFiles()) {
    const id = app.metadataCache.getFileCache(file)?.frontmatter?.["compendium-id"];
    if (typeof id === "string") add(id,file);
    const folder = fileKind(file.path);
    if (folder) add(nameKey(folder,file.basename),file);
  }
  return index;
}
function renderPrevious(entry) {
  const pages = entry.first === entry.last ? "p. "+entry.first : "pp. "+entry.first+"–"+entry.last;
  const pdf = "https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf#page="+entry.first;
  const subtitle=entry.folder.split("/").at(-1)+" · SRD 5.2.1";
  const body=entry.body.replace(/^#{3,4} /gm,"#### ");
  const contents=["### "+entry.name,"*"+subtitle+"*",body,
    "> [!player-reference]- Source reference",
    "> [System Reference Document 5.2.1, "+pages+"]("+pdf+")"+(entry.additionalPage?" · [Equipment table, p. "+entry.additionalPage+"]("+pdf.replace(/#page=\d+$/,"#page="+entry.additionalPage)+")":""),
    "> "+attribution];
  const quoted=contents.slice(0,3).join("\n\n")+"\n\n"+contents.slice(3).join("\n>\n").replace("reference\n>\n","reference\n");
  return ["<!-- dnd-compendium:begin "+entry.id+"/srd-5.2.1 -->","## SRD 5.2.1",
    "> [!compendium-card]\n"+quoted.split("\n").map(line=>line?"> "+line:">").join("\n"),
    "<!-- dnd-compendium:end "+entry.id+"/srd-5.2.1 -->"].join("\n\n");
}

const priorCards = require("./prior-cards");
const publisherPDF="https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf";
const sourceFingerprint="8974902d109d6e63672d7c490bde9ccf052410503d9cfa768237154fbc5e3d87";
const byId=new Map(entries.map(entry=>[entry.id,entry]));

function renderCard(entry) {
  const old=renderPrevious(entry);
  const start=old.indexOf("> [!compendium-card]");
  const end=old.lastIndexOf("\n\n<!-- dnd-compendium:end");
  // Keep the searchable Markdown and official citations beside the live sheet.
  const reference=old.slice(start,end).split("\n").slice(1).join("\n");
  return old.slice(0,start)+"> [!player-character]\n> ```dnd-compendium-entry\n> "+entry.id+
    "\n> ```\n>\n> > [!player-reference]- Imported source reference\n"+
    reference.replace(/^>/gm,"> >")+old.slice(end);
}

// In the SRD a named feature starts a sentence with a title followed by a period.
const featureTitle = /(^|(?<=[.!?]) )([A-Z][\p{L}’'\-]*(?: (?:[A-Z][\p{L}’'\-]*|a|an|and|or|of|the|to|in|with|from)){0,9}(?: \([^().\n]+\))?)\. (?=[“"A-Z0-9])/gu;

function featureSections(entry) {
  const creature=entry.folder==="Creatures";
  const species=entry.folder.endsWith("/Species");
  const paragraphs=entry.body.split("\n\n");
  let inActions=false;
  let found=false;
  const blocks=paragraphs.map(paragraph=>{
    if (paragraph.startsWith("### ")) inActions=true;
    if (!/^[A-Z]/.test(paragraph)) return paragraph;
    if (species || (creature && inActions)) {
      return paragraph.replace(featureTitle,(match,space,title)=>{
        found=true;
        return (space?"\n\n":"")+"#### "+title+"\n\n";
      });
    }
    return paragraph.replace(/^(Using a Higher-Level Spell Slot|Cantrip Upgrade)\. /,(_,title)=>{
      found=true;
      return "#### "+title+"\n\n";
    });
  });
  if (!found) return null;
  const markdown=blocks.join("\n\n");
  const first=markdown.search(/^#{3,4} /m);
  return {intro:markdown.slice(0,first).trimEnd(),sections:markdown.slice(first)};
}

function renderSplitCard(entry) {
  const card=renderCard(entry);
  const parts=featureSections(entry);
  if (!parts) return card;
  // Reconstruct the 0.8.3 layout to recognize unedited cards during reimport.
  const end=card.lastIndexOf("\n\n<!-- dnd-compendium:end");
  return card.slice(0,end).replace("\n> "+entry.id+"\n> ```","\n> "+entry.id+"\n> intro\n> ```")+
    "\n\n"+parts.sections+card.slice(end);
}

async function renderEntry(plugin,source,el,context) {
  const [id,mode]=source.trim().split(/\s+/);
  const entry=byId.get(id);
  if (!entry) {el.createEl("p",{text:"Unknown compendium entry."});return;}
  const shell=el.createDiv({cls:"dndcustom-player-statblock dndcustom-mm-view dndcustom-cs-root dnd-book"});
  shell.createEl("h3",{text:entry.name,cls:"dndcustom-cs-char-name"});
  const parts=featureSections(entry);
  const content=parts ? (mode==="intro" ? parts.intro : [parts.intro,parts.sections].filter(Boolean).join("\n\n")) : entry.body;
  const paragraphs=content ? content.split("\n\n") : [];
  const first=paragraphs[0] || "";
  const subtitle=first && first.length<100 && !/^[#|!\[*]/.test(first) && !/[.!?]$/.test(first) ? paragraphs.shift() : entry.folder.split("/").at(-1);
  shell.createEl("p",{text:subtitle+" · SRD 5.2.1",cls:"dndcustom-cs-char-sub"});
  const stats=shell.createDiv({cls:"dndcustom-card-stats"});
  const body=[];
  let inSection=false;
  for (const paragraph of paragraphs) {
    if (/^#{3,4} /.test(paragraph)) inSection=true;
    const fact=!inSection && paragraph.match(/^\*\*([^*\n]+):\*\* (.+)$/);
    if (fact && /^(Casting Time|Range|Duration|Components?|Cost|Weight|AC|HP|Initiative|Speed|CR|Size|Creature Type|Rarity|Attunement)$/i.test(fact[1])) {
      const pill=stats.createDiv({cls:"dndcustom-cs-pill"});
      pill.createSpan({text:fact[1]+":",cls:"dndcustom-cs-pill-label"});
      pill.createSpan({text:" "+fact[2],cls:"dndcustom-cs-pill-value"});
    } else body.push(paragraph);
  }
  if(!stats.childElementCount)stats.remove();
  if (!body.length) return;
  const main=shell.createDiv({cls:"dndcustom-cs-section"});
  const label=entry.folder==="Spells"?"Spell effect":entry.folder==="Creatures"?"Stat block":entry.folder.startsWith("Items")?"Item details":entry.folder.split("/").at(-1);
  main.createDiv({text:label,cls:"dndcustom-cs-section-hdr"});
  const {MarkdownRenderer,MarkdownRenderChild}=require("obsidian");
  const child=new MarkdownRenderChild(main);context.addChild(child);
  await MarkdownRenderer.render(plugin.app,body.join("\n\n"),main,context.sourcePath,child);
  for(const heading of main.querySelectorAll("h3,h4"))heading.classList.add("dndcustom-cs-section-hdr","dndcustom-feature-heading");
  for(const table of main.querySelectorAll("table")){
    const cells=Array.from(table.tBodies[0]?.rows||[],r=>Array.from(r.cells));
    if(cells.length===6 && cells.every((row,i)=>row.length===4 && row[0].textContent.trim()===["STR","DEX","CON","INT","WIS","CHA"][i])){
      table.classList.add("dndcustom-mm-abilities");
      child.register(plugin.configureAbilityLayout(shell,table,cells));
    }
  }
}
async function blockHash(text) {
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text.replace(/\r\n/g,"\n")));
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
}
function styleCards(el) {
  const selector=".callout[data-callout='compendium-card']";
  const cards=[...el.querySelectorAll(selector)];
  if (el.matches?.(selector)) cards.unshift(el);
  for (const callout of cards) {
    const content=callout.querySelector(":scope > .callout-content");
    if (!content || content.dataset.dndCardStyled || !content.querySelector("h3")) continue;
    content.dataset.dndCardStyled="1";
    content.classList.add("dndcustom-player-statblock","dndcustom-mm-view","dndcustom-cs-root","dnd-book");
    const children=[...content.children];
    const name=children.find(node=>node.tagName==="H3");
    name.classList.add("dndcustom-cs-char-name");
    const sub=name.nextElementSibling;
    if (sub?.tagName==="P") sub.classList.add("dndcustom-cs-char-sub");
    const doc=content.ownerDocument;
    const stats=doc.createElement("div");stats.className="dndcustom-card-stats";
    for (const node of children) {
      const label=node.firstElementChild;
      if (node.tagName!=="P" || label?.tagName!=="STRONG" || !/^(AC|HP|Initiative|Weight|Speed|CR|Cost|Range|Casting Time|Duration|Components?|Size):$/.test(label.textContent)) continue;
      if (node.textContent.length>100 || node.querySelector("br")) continue;
      node.classList.add("dndcustom-cs-pill");label.classList.add("dndcustom-cs-pill-label");
      const value=doc.createElement("span");value.className="dndcustom-cs-pill-value";
      while (label.nextSibling) value.append(label.nextSibling);
      node.append(value);stats.append(node);
    }
    if(stats.childElementCount)(sub||name).after(stats);
    const nav=doc.createElement("div");nav.className="dndcustom-character-tabs";nav.setAttribute("role","tablist");
    const panels=[];let panel;
    const add=title=>{
      const button=doc.createElement("button");button.type="button";button.className="dndcustom-character-tab";button.textContent=title;
      button.setAttribute("role","tab");nav.append(button);
      panel=doc.createElement("div");panel.className="dndcustom-character-panel";panel.setAttribute("role","tabpanel");content.append(panel);
      const own=panel;panels.push([button,own]);
      button.addEventListener("click",()=>{for(const [b,p] of panels){p.hidden=p!==own;b.setAttribute("aria-selected",String(p===own));b.classList.toggle("is-active",p===own);}});
    };
    content.append(nav);
    for (const node of children) {
      if (node===name||node===sub||node.parentElement!==content) continue;
      const heading=node.tagName==="H4";
      if (heading) node.classList.add("dndcustom-cs-section-hdr");
      if(node.matches(".callout[data-callout='player-reference']")) {content.append(node);continue;}
      if (!panel || (heading && /^(Traits|Actions|Bonus Actions|Reactions|Legendary Actions|Lair Actions|.* Class Features|.* Subclass.*)$/i.test(node.textContent))) add(heading?node.textContent:"Overview");
      panel.append(node);
    }
    if (panels.length>1) panels[0][0].click();
    else nav.remove();
  }
}

async function writeEntry(app, index, entry) {
  const vault=app.vault;
  const path="Compendium/"+entry.folder+"/"+filename(entry.name)+".md";
  const candidates = new Set([...(index.get(entry.id)||[]), ...(index.get(nameKey(entry.folder,entry.name))||[])]);
  const exact = vault.getAbstractFileByPath(path);
  if (exact) candidates.add(exact);
  if (candidates.size>1) throw Error("Multiple matching notes");
  const parts=featureSections(entry);
  const card=parts ? renderCard({...entry,body:[parts.intro,parts.sections].filter(Boolean).join("\n\n")}) : renderCard(entry);
  if (candidates.size) {
    const [file]=candidates;
    if (file.extension !== "md") throw Error("Destination is not a Markdown note");
    const before = await vault.read(file);
    const marker = "<!-- dnd-compendium:begin "+entry.id+"/srd-5.2.1 -->";
    if (before.includes(marker)) {
      const end="<!-- dnd-compendium:end "+entry.id+"/srd-5.2.1 -->";
      const start=before.indexOf(marker), finish=before.indexOf(end,start);
      if (finish<0 || before.lastIndexOf(marker)!==start || before.lastIndexOf(end)!==finish) throw Error("Conflicting source card markers");
      const previous=before.slice(start,finish+end.length);
      if (previous.replace(/\r\n/g,"\n")===card) return "existing";
      const hash=await blockHash(previous);
      if (previous.replace(/\r\n/g,"\n")!==renderPrevious(entry) && previous.replace(/\r\n/g,"\n")!==renderCard(entry) && previous.replace(/\r\n/g,"\n")!==renderSplitCard(entry) && hash!==entry.legacyHash && !priorCards[entry.id]?.includes(hash)) throw Error("Source card has local edits; review before replacing");
      await vault.process(file,current=>{
        if(current!==before)throw Error("Note changed during import");
        const replacement=previous.includes("\r\n")?card.replace(/\n/g,"\r\n"):card;
        return before.slice(0,start)+replacement+before.slice(finish+end.length);
      });
      return "updated";
    }
    if (/^## SRD 5\.2\.1\s*$/m.test(before)) throw Error("Existing source section has no verified importer markers");
    const cache = app.metadataCache.getFileCache(file)?.frontmatter;
    if (cache?.["compendium-id"] && cache["compendium-id"] !== entry.id) throw Error("Different entity ID at destination");
    await vault.process(file, current => {
      if (current !== before) throw Error("Note changed during import");
      return current.trimEnd()+"\n\n"+card+"\n";
    });
    return "added";
  }
  const directories=path.split("/").slice(0,-1);
  let folder="";
  for (const part of directories) {
    folder=folder ? folder+"/"+part : part;
    if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
  }
  const note=["---","compendium-id: "+entry.id,"kind: "+JSON.stringify(entry.folder.split("/").at(-1)),"---","","# "+entry.name,"",card,""].join("\n");
  const created=await vault.create(path,note);
  index.set(entry.id,new Set([created]));
  index.set(nameKey(entry.folder,entry.name),new Set([created]));
  return "created";
}
async function importAll(app, update) {
  update("Checking the official SRD 5.2.1 release on D&D Beyond…");
  const response=await require("obsidian").requestUrl({url:publisherPDF});
  const digest=await crypto.subtle.digest("SHA-256",response.arrayBuffer);
  if(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")!==sourceFingerprint)
    throw Error("D&D Beyond returned a different release. Import stopped before writing any notes.");
  const index=makeIndex(app);
  const result={created:0,added:0,updated:0,existing:0,issues:[]};
  for (const [i,entry] of entries.entries()) {
    try { result[await writeEntry(app,index,entry)]++; }
    catch (error) { result.issues.push(entry.name+" ("+entry.folder+"): "+error.message); }
    if ((i+1)%25===0) {
      update("Processed "+(i+1)+" of "+entries.length+" entries…");
      await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  return result;
}
function importSetting(plugin) {
  return {
    name:"Import all accessible content",
    desc:"Official D&D Beyond SRD 5.2.1 ("+entries.length+" entries). D&D Beyond account content is not connected.",
    render:setting=>renderSettings(plugin,setting)
  };
}
function renderSettings(plugin,setting) {
  let state=states.get(plugin);
  if (!state) {state={running:false,message:"",issues:[]};states.set(plugin,state);}
  const button=setting.controlEl.createEl("button",{text:"Import all accessible content"});
  button.addClass("mod-cta");
  const status=setting.descEl.createDiv({attr:{role:"status","aria-live":"polite"}});
  const details=setting.descEl.createEl("details");
  state.draw=()=>{
    button.disabled=state.running;
    status.textContent=state.message;
    details.hidden=!state.issues.length;
    details.replaceChildren();
    if (state.issues.length) {
      details.createEl("summary",{text:"Entries needing review ("+state.issues.length+")"});
      details.createEl("pre",{text:state.issues.join("\n")});
    }
  };
  state.draw();
  button.addEventListener("click",async()=>{
    if (state.running) return;
    state.running=true;state.issues=[];state.message="Starting bulk import…";state.draw();
    try {
      const r=await importAll(plugin.app,message=>{state.message=message;state.draw();});
      state.issues=r.issues;
      state.message=r.created+" notes created, "+r.added+" cards added, "+r.updated+" updated, "+r.existing+" already present, "+r.issues.length+" need review.";
    } catch (error) { state.message="Import interrupted: "+error.message; }
    finally {state.running=false;state.draw();}
  });
}
module.exports={importSetting,importAll,styleCards,renderEntry};
