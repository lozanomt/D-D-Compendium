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

// Version 0.8.5 embedded this spell's text in the note. Keep those cards readable offline.
const legacySpell={
  id:"spell-toll-the-dead", folder:"Spells", name:"Toll the Dead",
  sourceKey:"ddb-27-14615", sourceName:"Xanathar’s Guide to Everything",
};

// Class pages mix many subclass citations. Identify the base class independently.
function publication(raw) {
  const id=Number(raw.path?.split("/").pop().split("-")[0]);
  if (raw.category==="classes") {
    if (id>=2190875 && id<=2190886) return "Player's Handbook (2024)";
    if (id===252717 && /Tasha['\u2019]s Cauldron of Everything/i.test(raw.body)) return "Tasha's Cauldron of Everything (2014)";
    if (id>=1 && id<=12) return "Player's Handbook (2014)";
  }
  let book=(raw.sourceName||"").replace(/[\r\n<>\x60\[\]]/g," ").trim()
    .replace(/^Source\s*:\s*/i,"").replace(/,?\s+(?:pg\.|p\.|page)\s*\d+(?:[-\u2013]\d+)?$/i,"").trim();
  if (!book || /^D&D Beyond$/i.test(book)) return "Unverified source";
  if (/\((?:2014|2024)\)$/i.test(book) || /^(?:SRD|System Reference Document)\b/i.test(book)) return book;
  const core=/^(?:Player['\u2019]s Handbook|Monster Manual|Dungeon Master['\u2019]s Guide|Basic Rules|Free Rules|D&D Free Rules)$/i.test(book);
  const edition=raw.edition || (core ? (/^Basic Rules$/i.test(book)?"2014":"2024") : "");
  return book+(edition?" ("+edition+")":"");
}

// Convert fixed-width SRD tables only for display. Source text and edit hashes stay intact.
function srdTables(markdown) {
  return markdown.replace(/^\x60{3}text\r?\n([\s\S]*?)\r?\n\x60{3}$/gm,(_,data)=>{
    const lines=data.split(/\r?\n/);
    const noteIndex=lines.findIndex(line=>/^\*[A-Z]/.test(line));
    const notes=noteIndex<0?"":"\n\n"+lines.splice(noteIndex).join(" ");
    const parts=line=>line.trim().split(/ {2,}/);
    const top=lines[0].trim();
    const slots=top.includes("Spell Slots per Spell Level");
    const abbr=/^C +Concentration /.test(top);
    let depth=1;
    if (/^1d100 +1d100$/.test(top) || /Encounter Difficulty/.test(top) ||
        (slots && !/^Level +1 /.test(lines[1].trim()) && !/^Proficiency/.test(top))) depth=3;
    else if (slots || /^(?:Proficiency\b|Cleric +Prepared|Sorcerer$|Spell Slot +Sorcery|Eldritch +Prepared|Temperature +Wind|Similar +Off|Class +Change When|Save +Psychic|Number of +Lightning|Spell +Charge$|Charge\b|Distance Traveled)/.test(top)) depth=2;
    if (abbr) depth=0;
    const base=lines.slice(0,depth).sort((a,b)=>parts(b).length-parts(a).length || b.length-a.length)[0] || lines[1];
    const anchors=Array.from(base.matchAll(/\S+(?: \S+)*/g),m=>m.index+m[0].length/2);
    const width=anchors.length;
    const cells=line=>{
      const values=parts(line);
      if (values.length===width) return values;
      if (values.length===1 && /^\S/.test(line)) return [values[0],...Array(width-1).fill("")];
      const row=Array(width).fill("");
      for(const m of line.matchAll(/\S+(?: \S+)*/g)){
        const mid=m.index+m[0].length/2;
        const distances=anchors.map(x=>Math.abs(x-mid));
        const col=distances.indexOf(Math.min(...distances));
        row[col]=(row[col]+" "+m[0]).trim();
      }
      return row;
    };
    let header=Array(width).fill("");
    for(const line of lines.slice(0,depth)){
      const row=cells(line.replace(/[\u2014-]*Spell Slots per Spell Level[\u2014-]*|Distance Traveled Per .+|.*Encounter Difficulty.*/g,""));
      header=header.map((v,i)=>(v+" "+row[i]).trim());
    }
    if (slots) header=header.map(v=>/^\d$/.test(v)?"Slot "+v:v);
    if (abbr) header=["Abbreviation","Meaning","Abbreviation","Meaning"];
    if (/^Temperature +Wind/.test(top)) header=["Temperature Stage","Condition","Wind Stage","Condition"];
    const rows=[];
    for(const line of lines.slice(depth)){
      const row=cells(line);
      const last=rows.at(-1);
      if(last && !abbr && (!row[0] || (row.slice(1).every(x=>!x) && /^(Class +Hit Point|Example |Save +Psychic|Potion +HP|Similar +Off)/.test(top)))){
        row.forEach((value,i)=>{if(value) last[i]=last[i].endsWith("-")?last[i].slice(0,-1)+value:(last[i]+" "+value).trim();});
      } else rows.push(row);
    }
    return [header,Array(width).fill("---"),...rows].map(row=>"| "+row.map(v=>v.replace(/\|/g,"\\|")).join(" | ")+" |").join("\n")+notes;
  }).replace(/^(\| (?:Channel Divinity|Favored Enemy) \| Prepared Spells \| Slot 1 .*\n.*\n.*)\n\n(\| [^\n]+)\n\|(?: --- \|){7}$/gm,"$1\n$2");
}

function entityName(folder,name) {
  const clean=name.replace(/\s+/g," ").trim();
  return folder.endsWith("/Species") ? clean.replace(/\s+Species Details(?:\s+Legacy)?$/i,"") : clean;
}

// One field order for both formats. Keep rules, footnotes and class lists source-local.
const spellLabels=["Level","Casting Time","Range","Components","Duration","School","Attack/Save","Damage/Effect","Classes"];
function spellBody(body,name) {
  const blocks=body.split(/\n{2,}/);
  const fields=new Map();
  const intro=blocks[0].match(/^(?:Level ([1-9]) (\w+)|(\w+) Cantrip) \((.+)\)$/i);
  if (intro) {
    blocks.shift();
    const level=intro[1];
    fields.set("Level",level ? level+({1:"st",2:"nd",3:"rd"}[level]||"th") : "Cantrip");
    fields.set("School",intro[2]||intro[3]);
    fields.set("Classes",intro[4]);
  }
  while(blocks.length) {
    const fact=blocks[0].match(/^\*\*([^*\n]+):\*\*\s+(.+)$/);
    if(!fact) break;
    const key=fact[1].toLowerCase().replace(/^component$/,"components").replace(/^range\/area$/,"range");
    const label=spellLabels.find(l=>l.toLowerCase()===key);
    if(!label || fields.has(label)) break;
    fields.set(label,fact[2].trim());
    blocks.shift();
  }
  if(!fields.has("Casting Time")) return body;
  for (const label of ["Casting Time","Duration"]) {
    if(fields.has(label)) fields.set(label,fields.get(label)
      .replace(/^(Action|Bonus Action|Reaction)$/i,"1 $1")
      .replace(/^(\d+ )([a-z])(ctions?|onus Actions?|eactions?|ounds?|inutes?|ours?|ays?)$/i,(_,n,c,rest)=>n+c.toUpperCase()+rest));
  }
  if(fields.has("Range")) fields.set("Range",fields.get("Range").replace(/\bfeet\b/g,"ft.").replace(/\s+\)/g,")"));
  const material=fields.get("Components")?.match(/^([VSM, ]+M)\s+(\(.+\))$/);
  if(material){
    fields.set("Components",material[1]+" *");
    blocks.push("* - "+material[2]);
  }
  if(intro){
    const rules=blocks.join("\n\n");
    const saves=[...new Set(Array.from(rules.matchAll(/\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/gi),m=>m[1].slice(0,3).toUpperCase()))];
    const attacks=[...new Set(Array.from(rules.matchAll(/\b(melee|ranged) spell attack/gi),m=>m[1].toLowerCase()==="melee"?"Melee":"Ranged"))];
    const checks=[...attacks,...saves.map(s=>s+" Save")];
    if(checks.length) fields.set("Attack/Save",checks.join(", "));
    const effects=new Set();
    for(const match of rules.matchAll(/\b(?:has|gains|have|gain|receives) the (Blinded|Charmed|Deafened|Frightened|Grappled|Incapacitated|Invisible|Paralyzed|Petrified|Poisoned|Prone|Restrained|Stunned|Unconscious) condition\b/g))
      effects.add(match[1]);
    for(const match of rules.matchAll(/\b(?:takes?|deals?) (?:an extra )?\d+d\d+ (Acid|Bludgeoning|Cold|Fire|Force|Lightning|Necrotic|Piercing|Poison|Psychic|Radiant|Slashing|Thunder) damage\b/g))
      effects.add(match[1]);
    if(effects.size) fields.set("Damage/Effect",[...effects].join(", "));
  }
  let rules=blocks.join("\n\n");
  if(name==="Antipathy/Sympathy") rules=rules.replace(/([.!?]) +(Sympathy\. )/g,"$1\n\n$2");
  return [...spellLabels.filter(k=>fields.has(k)).map(k=>"**"+k+":** "+fields.get(k)),rules].join("\n\n");
}

// Only consume explicit item tag blocks, never mentions of tags in rules text.
function itemTags(body) {
  const tags=new Set();
  const lines=body.split("\n");
  for(let i=0;i<lines.length;i++){
    const heading=lines[i].match(/^(?:#{1,6}\s+)?(?:\*\*)?(?:(?:Magic )?Item |Equipment )?Tags(?:\*\*)?:?(?:\*\*)?(?:\s+(.+))?$/i);
    if(!heading || (heading[1] && !lines[i].includes(":"))) continue;
    let end=i+1;
    const values=[];
    function collect(line) {
      const labels=line.trim().replace(/^[-*]\s+/,"").split(/\s*[,;|]\s*/);
      if(!labels.every(label=>/^#?[\p{L}][\p{L}\d_/-]*(?: [\p{L}\d_-]+){0,4}$/u.test(label))) return false;
      for(const label of labels) {
        const parts=/^[A-Z]+(?: [A-Z]+)+$/.test(label)?label.split(" "):[label];
        values.push(...parts.map(v=>v.replace(/^#/,"").replace(/ +/g,"-").toLowerCase()));
      }
      return true;
    }
    if(heading[1] && !collect(heading[1])) continue;
    while(end<lines.length && (!lines[end].trim() || collect(lines[end]))) end++;
    if(!values.length) continue;
    for(const value of values) tags.add(value);
    lines.splice(i,end-i,"");
  }
  return {body:lines.join("\n").trim(),tags:[...tags]};
}

function mergeTags(frontmatter,incoming) {
  const old=frontmatter.tags;
  const tags=Array.isArray(old)?old.slice():typeof old==="string"?old.split(/\s*,\s*/).filter(Boolean):[];
  if(old!=null && typeof old!=="string" && !Array.isArray(old)) throw Error("Unexpected tags property format");
  const seen=new Set(tags.map(t=>String(t).trim().replace(/^#/,"").toLowerCase()));
  const added=incoming.filter(t=>!seen.has(t));
  if(added.length) frontmatter.tags=tags.concat(added);
  return added.length>0;
}

async function updateItemTags(app,file,tags) {
  if(!tags?.length) return false;
  const {getFrontMatterInfo,parseYaml}=require("obsidian");
  const info=getFrontMatterInfo(await app.vault.read(file));
  if(info.exists && !mergeTags(parseYaml(info.frontmatter)||{},tags)) return false;
  let changed=false;
  await app.fileManager.processFrontMatter(file,properties=>{changed=mergeTags(properties,tags);});
  return changed;
}

// Each account card carries its own searchable Markdown for offline rendering.
function libraryEntry(raw) {
  const name=entityName(raw.folder,raw.name);
  const slug=name.normalize("NFKD").toLowerCase().replace(/['’]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  const uid=raw.path.split("/").pop();
  if (!slug || !filename(name) || /[<>\x60\[\]]/.test(name) || !/^[a-z0-9-]+$/i.test(uid))
    throw Error("Unsupported entry name or ID");
  const matches=entries.filter(e=>nameKey(e.folder,e.name)===nameKey(raw.folder,name) &&
    (e.folder===raw.folder || (raw.category==="equipment" && !e.folder.startsWith("Items/Magic Items"))));
  if (matches.length>1) throw Error("Ambiguous SRD match");
  const canonical=matches[0];
  const sourceKey="ddb-"+raw.category+"-"+(uid.match(/^\d+(?=-)/)?.[0] || uid);
  const id=canonical?.id || (raw.category==="spells"?"spell":raw.category)+"-"+slug;
  let body=raw.body.replace(/\r/g,"").replace(/[<>\x60]/g,c=>({"<":"‹",">":"›","\x60":"’"})[c])
    .replace(/\[/g,"［").replace(/\]/g,"］").replace(/~/g,"～").trim();
  let tags=[];
  if(raw.category==="equipment" || raw.category==="magic-items") ({body,tags}=itemTags(body));
  if (!body) throw Error("Missing rules");
  const sourceName=publication(raw);
  return {id,tags,name:canonical?.name || name,folder:canonical?.folder || raw.folder,sourceKey,sourceName,body:raw.folder==="Spells"?spellBody(body,name):body,url:raw.url};
}

async function libraryCard(entry) {
  const {id,name,folder,sourceName,sourceKey,url,body}=entry;
  const key=id+"/"+sourceKey;
  const metadata=JSON.stringify({name,folder,sourceName});
  const lines=["## "+sourceName,"","> [!player-character]","> ```"+"dnd-compendium-entry",
    "> ddb "+metadata,...body.split("\n").map(line=>line?"> "+line:">"),"> ```",">",
    "> > [!player-reference]- Imported source reference","> > [Open on D&D Beyond]("+url+")"];
  const content=lines.join("\n");
  return ["<!-- dnd-compendium:begin "+key+" -->","<!-- ddb-sha256 "+await blockHash(content)+" -->",
    content,"<!-- dnd-compendium:end "+key+" -->"].join("\n");
}

async function unchangedLibraryCard(previous) {
  const lines=previous.replace(/\r\n/g,"\n").split("\n");
  return lines[1]==="<!-- ddb-sha256 "+await blockHash(lines.slice(2,-1).join("\n"))+" -->";
}

function storedEntry(source) {
  const [header,...lines]=source.trim().split(/\r?\n/);
  try {
    const {name,folder,sourceName}=JSON.parse(header.slice(4));
    if ([name,folder,sourceName].every(v=>typeof v==="string" && v.length>0))
      return {name:entityName(folder,name),folder,sourceName,body:lines.join("\n")};
  } catch {return null;}
}

// Older imports packed the second header row to the left. Identify the slot
// sequence before merging so the first actual level remains a data row.
function mergeCardHeaders(table) {
  const head=table.tHead;
  if(!head || head.rows.length!==1) return;
  const top=head.rows[0];
  const cells=Array.from(top.cells);
  if(cells.some(c=>c.colSpan>1 || c.rowSpan>1)) return;
  const label=c=>c.textContent.trim();
  const group=cells.findIndex(c=>/spell slots per spell level/i.test(label(c)));
  const first=table.tBodies[0]?.rows[0];
  if(group>=0 && first && first.cells.length===cells.length){
    const lower=Array.from(first.cells).filter(c=>label(c));
    const start=lower.findIndex(c=>/^1(?:st)?$/i.test(label(c)));
    const slots=lower.slice(start);
    const offset=cells.length-slots.length;
    const full=start===offset && lower.length===cells.length && cells.every((c,i)=>i===group || !label(c));
    const packed=start===0 && offset===group && cells.slice(group+1).every(c=>!label(c));
    if((packed || full) && offset>0 && slots.length>=2 && slots.length<=9 &&
        slots.every((c,i)=>label(c).replace(/(st|nd|rd|th)$/i,"")===String(i+1))){
      const parent=cells[group];
      const sub=head.insertRow();
      const fixed=[];
      for(let i=0;i<offset;i++){
        const th=full?table.ownerDocument.createElement("th"):cells[i];
        if(full) th.textContent=label(lower[i]);
        th.rowSpan=2;
        th.scope="col";
        th.style.verticalAlign="middle";
        fixed.push(th);
      }
      parent.textContent="Spell Slots per Spell Level";
      parent.colSpan=slots.length;
      parent.scope="colgroup";
      parent.style.textAlign="center";
      top.replaceChildren(...fixed,parent);
      for(const cell of slots){
        const th=table.ownerDocument.createElement("th");
        th.textContent=label(cell);
        th.scope="col";
        th.style.textAlign="center";
        sub.appendChild(th);
      }
      first.remove();
      return;
    }
  }
  // Leading blanks have no parent. Never combine cells in the data rows.
  let previous;
  for(const cell of cells){
    if(label(cell) || cell.children.length){previous=cell;continue;}
    if(!previous) continue;
    previous.colSpan++;
    previous.scope="colgroup";
    previous.style.textAlign="center";
    cell.remove();
  }
}

// Legacy DDB embeds some companions as a sequence of plain paragraphs.
function companionSections(body) {
  const chunks=[];
  const abilities=["STR","DEX","CON","INT","WIS","CHA"];
  const stat=/^(Armor Class|Hit Points|Speed|Saving Throws|Skills|Damage Immunities|Condition Immunities|Damage Resistances|Damage Vulnerabilities|Senses|Languages|Challenge|Proficiency Bonus(?: \(PB\))?):?\s+(.+)$/i;
  const add=(items,companion=false)=>{
    if(items.length) chunks.push({markdown:items.join("\n\n"),companion});
  };
  let start=0;
  for(let i=5;i+11<body.length;i++){
    if(body[i]!=="STR" || !abilities.every((key,j)=>body[i+j*2]===key &&
        /^\d+\s*\([+\-\u2212]?\d+\)$/.test(body[i+j*2+1]))) continue;
    const first=i-5;
    if(first<start || !/^(Tiny|Small|Medium|Large|Huge|Gargantuan)\s+/i.test(body[first+1]) ||
       !/^Armor Class /.test(body[i-3]) || !/^Hit Points /.test(body[i-2]) || !/^Speed /.test(body[i-1])) continue;
    add(body.slice(start,first));
    let end=i+12;
    while(end<body.length && !/^#{1,3} /.test(body[end])) end++;
    const title=body[first].replace(/^#+ /,"").replace(/\b[A-Z]{2,}\b/g,w=>w[0]+w.slice(1).toLowerCase());
    const format=line=>line.replace(stat,"**$1:** $2")
      .replace(/\uff3b(d\d+)(s?)\uff3d/gi,"\\[$1$2\\]")
      .replace(/^(Traits|Actions?|Bonus Actions?|Reactions?|Legendary Actions)$/i,"#### $1");
    const row=cells=>"| "+cells.join(" | ")+" |";
    const table=[row(abilities),row(abilities.map(()=>":---:")),row(abilities.map((_,j)=>body[i+2*j+1]))].join("\n");
    add(["### "+title,"*"+body[first+1]+"*",...body.slice(i-3,i).map(format),
      table,...body.slice(i+12,end).map(format)],true);
    start=end;
    i=end-1;
  }
  add(body.slice(start));
  return chunks;
}

// Normalize the two DDB monster layouts into the same four columns used by
// configureAbilityLayout for player characters and NPCs.
function creatureBody(markdown) {
  const keys=["STR","DEX","CON","INT","WIS","CHA"];
  const section=/^(Traits|Actions|Bonus Actions|Reactions|Legendary Actions|Mythic Actions|Lair Actions|Regional Effects)$/i;
  const facts=/^(Armor Class|AC|Hit Points|HP|Initiative|Speed|Challenge|CR|Proficiency Bonus|Saving Throws|Skills|Damage Resistances|Resistances|Damage Immunities|Condition Immunities|Immunities|Damage Vulnerabilities|Vulnerabilities|Senses|Languages|Gear|Equipment):?\s+(.+)$/i;
  const blocks=markdown.split(/\n{2,}/).map(block=>section.test(block)?"### "+block:block);
  const end=blocks.findIndex(block=>/^#{2,4} /.test(block));
  const front=blocks.splice(0,end<0?blocks.length:end);
  const summary=[],details=[];
  let subtitle="";
  const stat=(key,value)=>{
    const label=({"Armor Class":"AC","Hit Points":"HP",Challenge:"CR","Proficiency Bonus":"PB"})[key]||key;
    const line="**"+label+":** "+value;
    if(["AC","HP","Initiative","Speed","CR","PB"].includes(label)) summary.push(line);
    else details.push(line);
  };
  const table=rows=>["| Ability | Score | Modifier | Save |","| --- | --- | --- | --- |",...rows].join("\n");
  const saveLine=front.find(block=>/^(?:\*\*)?Saving Throws\b/i.test(block))||"";
  const saves=new Map(Array.from(saveLine.matchAll(/\b(STR|DEX|CON|INT|WIS|CHA)\s+([+\-\u2212]\d+)(?=\s*(?:,|$))/gi),m=>[m[1].toUpperCase(),m[2]]));
  for(let i=0;i<front.length;i++){
    const block=front[i];
    if(!subtitle && /^(?:Tiny|Small|Medium|Large|Huge|Gargantuan)\s+/i.test(block) && block.length<180){
      subtitle=block;
      continue;
    }
    if(block==="STR"){
      const rows=[];
      for(const [j,key] of keys.entries()){
        const value=front[i+2*j+1]?.match(/^(\d+)\s*\(([+\-\u2212]?\d+)\)$/);
        if(front[i+2*j]!==key || !value) break;
        const bonus=saves.get(key) || (saveLine.toUpperCase().includes(key)?"\u2014":value[2]);
        rows.push("| "+[key,value[1],value[2],bonus].join(" | ")+" |");
      }
      if(rows.length===6){details.push(table(rows));i+=11;continue;}
    }
    if(block.startsWith("|") && front[i+1]?.startsWith("|")){
      const rows=[block,front[i+1]].flatMap(part=>part.split("\n").slice(2));
      if(rows.length===6 && rows.every((r,j)=>r.split("|").length===6 && r.split("|")[1].trim()===keys[j])){
        details.push(table(rows));i++;continue;
      }
    }
    const plain=block.replace(/^\*\*([^*]+?):\*\*\s+/,"$1 ");
    const combat=plain.match(/^AC\s+(.+?)\s+Initiative\s+(.+)$/i);
    if(combat){stat("AC",combat[1]);stat("Initiative",combat[2]);continue;}
    const match=plain.match(facts);
    if(match) stat(match[1],match[2]);
    else details.push(block);
  }
  return [subtitle,...summary,...details,...blocks].filter(Boolean).join("\n\n");
}

async function renderEntry(plugin,source,el,context) {
  const [id,mode]=source.trim().split(/\s+/);
  const entry=id==="ddb" ? storedEntry(source) : id===legacySpell.id+"/"+legacySpell.sourceKey
    ? {...legacySpell,body:source.trim().split(/\r?\n/).slice(1).join("\n").replace(/^ +$/gm,"")}
    : byId.get(id);
  if (!entry) {el.createEl("p",{text:"Unknown compendium entry."});return;}
  const shell=el.createDiv({cls:"dndcustom-player-statblock dndcustom-mm-view dndcustom-cs-root dnd-book"});
  shell.createEl("h3",{text:entry.name,cls:"dndcustom-cs-char-name"});
  let display=entry;
  if(entry.folder==="Spells") display={...entry,body:spellBody(entry.body,entry.name)};
  if(entry.folder==="Creatures") display={...entry,body:creatureBody(entry.body)};
  const parts=featureSections(display);
  const content=parts ? (mode==="intro" ? parts.intro : [parts.intro,parts.sections].filter(Boolean).join("\n\n")) : display.body;
  const paragraphs=content ? (entry.sourceKey || id==="ddb" ? content : srdTables(content)).split("\n\n") : [];
  if(entry.folder==="Character Options/Classes"){
    while(/^\*\*(?:Challenge:\*\* Proficiency Bonus \(PB\)|Attunement:\*\* Dungeon Master['\u2019]s Guide)$/.test(paragraphs[0])) paragraphs.shift();
  }
  const first=paragraphs[0] || "";
  const subtitle=first && first.length<100 && !/^[#|!\[*]/.test(first) && !/[.!?]$/.test(first) ? paragraphs.shift() : entry.folder.split("/").at(-1);
  shell.createEl("p",{text:subtitle+" · "+(entry.sourceName || "SRD 5.2.1"),cls:"dndcustom-cs-char-sub"});
  const stats=shell.createDiv({cls:"dndcustom-card-stats"});
  const body=[];
  let inSection=false;
  for (const paragraph of paragraphs) {
    if (/^#{3,4} /.test(paragraph)) inSection=true;
    const fact=!inSection && paragraph.match(/^\*\*([^*\n]+):\*\* (.+)$/);
    if (fact && /^(Casting Time|Range|Duration|Components?|Cost|Weight|AC|HP|Initiative|Speed|CR|PB|Size|Creature Type|Rarity|Attunement)$/i.test(fact[1])) {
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
  for(const section of companionSections(body)){
    const target=section.companion?main.createDiv({cls:"dndcustom-companion"}):main;
    await MarkdownRenderer.render(plugin.app,section.markdown,target,context.sourcePath,child);
  }
  for(const heading of main.querySelectorAll("h3,h4"))heading.classList.add("dndcustom-cs-section-hdr","dndcustom-feature-heading");
  for(const table of main.querySelectorAll("table")){
    mergeCardHeaders(table);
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
function styleCards(el,context) {
  // Mark only the outer headings adjoining an importer-owned card.
  const headings=[...el.querySelectorAll("h1,h2")];
  if (el.matches?.("h1,h2")) headings.unshift(el);
  const section=headings.length && context?.getSectionInfo?.(el);
  if (section) {
    const lines=section.text.split(/\r?\n/);
    const marker=/^<!-- dnd-compendium:begin [^ ]+ -->$/;
    for (let i=section.lineStart;i<=section.lineEnd && i<lines.length;i++) {
      const match=/^(#{1,2}) (.+)$/.exec(lines[i]);
      if (!match) continue;
      const level=match[1].length;
      let j=i+(level===1?1:-1);
      while (j>=0 && j<lines.length && (!lines[j].trim() || /^<!-- ddb-sha256 /.test(lines[j]))) j+=level===1?1:-1;
      if (!marker.test(lines[j])) continue;
      const heading=headings.find(h=>h.tagName==="H"+level && !h.closest(".callout") &&
        (h.getAttribute("data-heading")===match[2] || h.textContent.trim()===match[2]));
      heading?.classList.add("dndcustom-outer-heading");
    }
  }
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
  const sourceKey=entry.sourceKey || "srd-5.2.1";
  const originalBody=parts ? [parts.intro,parts.sections].filter(Boolean).join("\n\n") : entry.body;
  const card=entry.sourceKey ? await libraryCard(entry) : renderCard({...entry,body:srdTables(originalBody)});
  if (candidates.size) {
    const [file]=candidates;
    if (file.extension !== "md") throw Error("Destination is not a Markdown note");
    const before = await vault.read(file);
    const marker = "<!-- dnd-compendium:begin "+entry.id+"/"+sourceKey+" -->";
    if (before.includes(marker) || before.includes("<!-- dnd-compendium:end "+entry.id+"/"+sourceKey+" -->")) {
      const end="<!-- dnd-compendium:end "+entry.id+"/"+sourceKey+" -->";
      const start=before.indexOf(marker), finish=before.indexOf(end,start);
      if (start<0 || finish<0 || before.lastIndexOf(marker)!==start || before.lastIndexOf(end)!==finish) throw Error("Conflicting source card markers");
      const previous=before.slice(start,finish+end.length);
      if (previous.replace(/\r\n/g,"\n")===card) return await updateItemTags(app,file,entry.tags) ? "updated" : "existing";
      const hash=await blockHash(previous);
      if (entry.sourceKey) {
        if (!await unchangedLibraryCard(previous)) throw Error("Source card has local edits");
      } else if (previous.replace(/\r\n/g,"\n")!==renderPrevious(entry) && previous.replace(/\r\n/g,"\n")!==renderCard({...entry,body:originalBody}) && previous.replace(/\r\n/g,"\n")!==renderCard(entry) && previous.replace(/\r\n/g,"\n")!==renderSplitCard(entry) && hash!==entry.legacyHash && !priorCards[entry.id]?.includes(hash)) throw Error("Source card has local edits; review before replacing");
      await vault.process(file,current=>{
        if(current!==before)throw Error("Note changed during import");
        const replacement=previous.includes("\r\n")?card.replace(/\n/g,"\r\n"):card;
        return before.slice(0,start)+replacement+before.slice(finish+end.length);
      });
      await updateItemTags(app,file,entry.tags);
      return "updated";
    }
    if (entry.sourceKey && before.includes("<!-- dnd-compendium:begin "+legacySpell.id+"/"+legacySpell.sourceKey+" -->") && entry.sourceKey==="ddb-spells-14615")
      return "existing";
    if (!entry.sourceKey && /^## SRD 5\.2\.1\s*$/m.test(before)) throw Error("Existing source section has no verified importer markers");
    const cache = app.metadataCache.getFileCache(file)?.frontmatter;
    if (cache?.["compendium-id"] && cache["compendium-id"] !== entry.id) throw Error("Different entity ID at destination");
    await vault.process(file, current => {
      if (current !== before) throw Error("Note changed during import");
      return current.trimEnd()+"\n\n"+card+"\n";
    });
    await updateItemTags(app,file,entry.tags);
    return "added";
  }
  const directories=path.split("/").slice(0,-1);
  let folder="";
  for (const part of directories) {
    folder=folder ? folder+"/"+part : part;
    if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
  }
  const properties=entry.tags?.length?["tags:",...entry.tags.map(tag=>"  - "+JSON.stringify(tag))]:[];
  const note=["---","compendium-id: "+entry.id,"kind: "+JSON.stringify(entry.folder.split("/").at(-1)),...properties,"---","","# "+entry.name,"",card,""].join("\n");
  const created=await vault.create(path,note);
  index.set(entry.id,new Set([created]));
  index.set(nameKey(entry.folder,entry.name),new Set([created]));
  return "created";
}
async function importAll(app, update, options={}) {
  if(!options.targets){
  update("Checking the official SRD 5.2.1 release on D&D Beyond…");
  const response=await require("obsidian").requestUrl({url:publisherPDF});
  const digest=await crypto.subtle.digest("SHA-256",response.arrayBuffer);
  if(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")!==sourceFingerprint)
    throw Error("D&D Beyond returned a different release. Import stopped before writing any notes.");
  }
  const index=makeIndex(app);
  const result={created:0,added:0,updated:0,existing:0,issues:[],locked:0};
  result.checked=new Set();
  if(!options.targets) for (const [i,entry] of entries.entries()) {
    if (options.signal?.aborted) break;
    try { result[await writeEntry(app,index,entry)]++; }
    catch (error) { result.issues.push(entry.name+" ("+entry.folder+"): "+error.message); }
    if ((i+1)%25===0) {
      update("Processed "+(i+1)+" of "+entries.length+" entries…");
      await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  if (options.partition && !options.signal.aborted) {
    try {
      await options.library.importLibrary(options.plugin,options.partition,async raw=>{
        const entry=libraryEntry(raw);
        if (entry.sourceName==="Unverified source") result.issues.push(raw.path+" - Publication not identified");
        const outcome=await writeEntry(app,index,entry);
        result[outcome]++;
        return [...(index.get(entry.id)||index.get(nameKey(entry.folder,entry.name))||[])][0]?.path;
      },update,options.signal,result,options.account.accountPage,options.targets);
    } catch (error) {
      if (!options.signal.aborted) result.interrupted=error.message;
    }
  }
  return result;
}
function cancelImport(plugin) {
  states.get(plugin)?.controller?.abort();
}
function importSetting(plugin,account,library) {
  return {
    name:"Import all accessible content",
    desc:"Imports SRD 5.2.1 and, when connected, checks all eight D&D Beyond categories. Interrupted scans resume automatically for the same account within 24 hours.",
    render:setting=>renderSettings(plugin,setting,account,library)
  };
}
function renderSettings(plugin,setting,account,library) {
  let state=states.get(plugin);
  if (!state) {state={running:false,message:"",issues:[]};states.set(plugin,state);}
  const adapter=plugin.app.vault.adapter;
  const path=plugin.manifest?.dir && plugin.manifest.dir+"/import-review.json";
  const route=line=>line.match(/^\/(?:classes|backgrounds|species|races|feats|spells|equipment|magic-items|monsters)\/[a-z0-9-]+(?= - )/i)?.[0];
  const button=setting.controlEl.createEl("button",{text:"Import all accessible content"});
  button.addClass("mod-cta");
  let stop,retry;
  if (typeof AbortController!=="undefined") {
    retry=setting.controlEl.createEl("button",{text:"Retry review entries"});
    retry.addEventListener("click",()=>run(true));
    stop=setting.controlEl.createEl("button",{text:"Stop"});
    stop.addEventListener("click",()=>cancelImport(plugin));
  }
  const status=setting.descEl.createDiv({attr:{role:"status","aria-live":"polite"}});
  const details=setting.descEl.createEl("details");
  state.draw=()=>{
    button.disabled=state.running || !!state.loading;
    if(retry) retry.hidden=state.running || !state.issues.some(route);
    if (stop) stop.style.display=state.running?"":"none";
    status.textContent=state.message;
    details.hidden=state.running || !state.issues.length;
    if(state.running) return;
    details.replaceChildren();
    if (state.issues.length) {
      details.createEl("summary",{text:"Entries needing review ("+state.issues.length+")"});
      details.createEl("pre",{text:state.issues.join("\n")});
    }
  };
  state.draw();
  if(path && !state.loaded && !state.running){
    state.loaded=true;state.loading=true;state.draw();
    (async()=>{
      if(await adapter.exists(path)){
        const saved=JSON.parse(await adapter.read(path));
        if(Array.isArray(saved) && saved.every(v=>typeof v==="string")) state.issues=saved;
      }
    })().catch(()=>{state.message="Could not load the saved review list.";}).finally(()=>{state.loading=false;state.draw();});
  }
  button.addEventListener("click",()=>run(false));
  async function run(retryOnly){
    if (state.running || state.loading) return;
    const targets=retryOnly?[...new Set(state.issues.map(route).filter(Boolean))]:null;
    if(targets && !targets.length) return;
    state.running=true;state.message=retryOnly?"Retrying saved entries.":"Starting bulk import.";state.draw();
    try {
      state.controller=typeof AbortController!=="undefined" ? new AbortController() : null;
      const partition=await account.libraryPartition(plugin);
      if(targets && !partition) throw Error("Verify your D&D Beyond connection to retry.");
      const signal=state.controller?.signal;
      const r=await importAll(plugin.app,message=>{state.message=message;state.draw();},{plugin,partition,library,signal,account,targets});
      const keep=state.issues.filter(line=>route(line)?!r.checked.has(route(line)):!!targets);
      state.issues=[...new Set([...keep,...r.issues])];
      if(path) await adapter.write(path,JSON.stringify(state.issues,null,2));
      const prefix=signal?.aborted?"Stopped. ":r.interrupted?"Interrupted. "+r.interrupted+" ":partition?"":"SRD only. ";
      state.message=prefix+r.created+" notes created, "+r.added+" cards added, "+r.updated+" updated, "+r.existing+" already present, "+state.issues.length+" need review."+(partition?" "+r.locked+" locked, "+(r.fast||0)+" lightweight, "+(r.resumed||0)+" resumed.":"");
    } catch (error) { state.message="Import interrupted: "+error.message; }
    finally {state.controller=null;state.running=false;state.draw();}
  }
}
function npcReference(id,lineage) {
  const entry=byId.get(id);
  if(!entry)return null;
  const body=featureSections(entry)?.sections || entry.body;
  const names=Array.from(body.matchAll(/^#### (.+)$/gm),match=>match[1]);
  const row=entry.body.split("\n").find(line=>line.startsWith("| "+entry.name+" |"));
  const speed=entry.body.match(/^\*\*Speed:\*\* (.+)$/m)?.[1];
  let ancestryDamage;
  if(id==='species-dragonborn'&&lineage){
    const ancestor=String(lineage).trim().toLowerCase().replace(/ dragon$/,'');
    for(const line of entry.body.split('\n').filter(l=>l.startsWith('| '))){
      const cells=line.split('|').slice(1,-1).map(s=>s.trim());
      for(let i=0;i<cells.length;i+=2)if(cells[i].toLowerCase()===ancestor&&/^[A-Z][a-z]+$/.test(cells[i+1]))ancestryDamage=cells[i+1];
    }
  }
  return {speed,ancestryDamage,summary:names.join(" · ") || row?.split("|").slice(2,4).join(" · ").trim() || ""};
}
const spellKey=name=>name.toLowerCase().replace(/[^a-z0-9]/g,"");
const srdSpells=new Set(entries.filter(e=>e.folder==="Spells").map(e=>spellKey(e.name)));
function hasSrdSpell(name) { return srdSpells.has(spellKey(name)); }
module.exports={cancelImport,hasSrdSpell,importSetting,importAll,styleCards,renderEntry,npcReference};
