"use strict";
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=process.argv[2]||__dirname;
let stored=JSON.parse(fs.readFileSync(path.join(root,'data.json'),'utf8'));
delete stored.__customRuntime;
stored.outputFolder='Characters/Custom Importer';
stored.includeSpells=stored.includeEquipment=stored.includeFeatures=stored.includeBackstory=true;
let writes=0, apiCalls=0, offline=false;
const notices=[];
class Element {
  constructor(tag='div',options={}) { this.tag=tag;this.children=[];this.listeners={};this.style={};this.textContent=options.text||'';this.value=options.attr?.value||'';this.classes=new Set((options.cls||'').split(/\s+/).filter(Boolean));this.classList={toggle:(k,v)=>v?this.classes.add(k):this.classes.delete(k),add:(...v)=>v.forEach(k=>this.classes.add(k)),remove:(...v)=>v.forEach(k=>this.classes.delete(k))}; }
  createEl(tag,options){const e=new Element(tag,options);this.children.push(e);return e;}
  createDiv(options){return this.createEl('div',typeof options==='string'?{cls:options}:options);}
  createSpan(options){return this.createEl('span',options);}
  addClass(...names){names.forEach(k=>this.classes.add(k));}
  removeClass(...names){names.forEach(k=>this.classes.delete(k));}
  toggleClass(k,v){this.classList.toggle(k,v);}
  setText(value){this.textContent=String(value);}
  setAttr(k,v){this[k]=v;}
  setCssStyles(value){Object.assign(this.style,value);}
  addEventListener(name,callback){(this.listeners[name]??=[]).push(callback);}
  empty(){this.children=[];}
  remove(){this.removed=true;}
  querySelector(selector){const cls=selector.slice(1);return this.walk().find(e=>e.classes.has(cls))||null;}
  walk(){return [this,...this.children.flatMap(e=>e.walk())];}
  async click(){for(const fn of this.listeners.click||[])await fn({stopPropagation(){}});}
}
class Modal { constructor(app){this.app=app;this.modalEl=new Element();this.contentEl=this.modalEl.createDiv();}open(){this.onOpen();Modal.last=this;} }
class Plugin {
  register() {}
  registerMarkdownPostProcessor(processor) { this.markdownPostProcessor = processor; }
  async loadData(){return JSON.parse(JSON.stringify(stored));}
  async saveData(data){stored=JSON.parse(JSON.stringify(data));}
  addSettingTab(){} addRibbonIcon(){} addCommand(command){(this.commands??=[]).push(command);}
  registerMarkdownCodeBlockProcessor(name,renderer){assert(!this.processors.has(name),'Duplicate processor '+name);this.processors.set(name,renderer);}
}
const char={id:123,name:'Test Monk',classes:[{definition:{name:'Monk'},level:3,classFeatures:[{definition:{name:'Martial Arts',description:'Martial arts feature'}}]},{definition:{name:'Cleric'},level:1,classFeatures:[]}],race:{fullName:'Human',racialTraits:[],weightSpeeds:{normal:{walk:30}}},background:{definition:{name:'Soldier'}},stats:[{id:1,value:8},{id:2,value:17},{id:3,value:14},{id:4,value:10},{id:5,value:15},{id:6,value:8}],bonusStats:[],overrideStats:[],modifiers:{class:[{type:'proficiency',subType:'dexterity-saving-throws'},{type:'proficiency',subType:'stealth'}]},baseHitPoints:23,removedHitPoints:0,temporaryHitPoints:0,inventory:[{equipped:true,quantity:1,definition:{name:'Quarterstaff',weight:4}}],classSpells:[{spells:[{prepared:true,definition:{name:'Cure Wounds',level:1,school:'Abjuration',description:'Healing spell'}}]}],spellSlots:[{level:1,max:2}],spells:{},feats:[{definition:{name:'Alert',description:'Initiative feature'}}],actions:{},traits:{},notes:{},currencies:{gp:25}};
const obsidian={MarkdownRenderChild:class{constructor(el){this.containerEl=el;}},parseYaml:text=>({tags:text.includes("player-character")?["player-character"]:[]}),Plugin,Modal,PluginSettingTab:class{},Notice:class{constructor(text){notices.push(text);}},normalizePath:v=>v.replace(/\\/g,'/'),requestUrl:async()=>{apiCalls++;if(offline)throw Error('Offline');return {json:{data:JSON.parse(JSON.stringify(char))}};}};
const moduleStub={exports:{}};
vm.runInNewContext(fs.readFileSync(path.join(root,'main.js'),'utf8'),{module:moduleStub,exports:moduleStub.exports,require:name=>{assert.equal(name,'obsidian');return obsidian;},console:{...console,warn(){}},AbortController,setTimeout,clearTimeout},{filename:'main.js'});
const Custom=moduleStub.exports.default||moduleStub.exports;
const fence=String.fromCharCode(96).repeat(3);
const originalContent='Original note and player annotations\n\n'+fence+'dnd-sheet-launcher\ncharId:123\n'+fence+'\n';
const original={path:'Characters/Original.md',meta:{tags:['player-character']},content:originalContent};
const files=new Map([[original.path,original]]);
function app(originalEnabled=false){return {plugins:{enabledPlugins:new Set(originalEnabled?['dndbeyond-importer']:[]),plugins:{}},workspace:{onLayoutReady:fn=>fn(),getActiveFile:()=>original},metadataCache:{getFileCache:file=>({frontmatter:file.meta})},vault:{cachedRead:async file=>file.content,getMarkdownFiles:()=>[...files.values()],getAbstractFileByPath:p=>files.get(p),createFolder:async()=>{},create:async(p,content)=>{writes++;const file={path:p,content,meta:{tags:["player-character"]}};files.set(p,file);return file;},modify:async(file,content)=>{writes++;file.content=content;}}};}
async function start(active=false){const p=new Custom();p.processors=new Map();p.app=app(active);await p.onload();return p;}
(async()=>{
 const p=await start();
 const npcModule={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'lib','npc.js'),'utf8'),{module:npcModule,require:()=>obsidian});
 const npc=npcModule.exports;
 const companion={level:5,dex:16,training:{dex:1,Stealth:2}};
 assert.equal(npc.checkBonus({},'dex','dex'),null);
 assert.equal(npc.checkBonus({dex:16,training:{dex:1}},'dex','dex'),null);
 assert.equal(npc.checkBonus(companion,'dex','dex'),6);
 assert.equal(npc.checkBonus(companion,'Stealth','dex'),9);
 assert.equal(npc.checkBonus({...companion,bonuses:{Stealth:0}},'Stealth','dex'),0);
 assert.equal(npc.diceParts('2d6 - 1').bonus,-1);
 assert.throws(()=>npc.diceParts('1d0'));
 assert.equal(npc.slotCounts('4, 3, 2')[2],2);
 assert.throws(()=>npc.slotCounts('4, -1'));
 const wounded={tempHp:3};
 npc.adjust(wounded,8);
 assert.deepEqual(wounded,{tempHp:0,damage:5});
 npc.adjust(wounded,-2);
 assert.equal(wounded.damage,3);
 const known={hp:6,maxHp:12};
 npc.adjust(known,9);
 assert.equal(known.hp,0);
 npc.adjust(known,-20);
 assert.equal(known.hp,12);
 const twoCards='Before\r\n~~~dnd-npc\r\nname: Mira\r\n~~~\r\n> ~~~dnd-npc\r\n> name: Ash\r\n> ~~~\r\nAfter';
 assert.equal(npc.replaceCard(twoCards,'name: Ash','name: Ash\nhp: 8'),twoCards.replace('name: Ash','name: Ash\r\n> hp: 8'));
 assert.throws(()=>npc.replaceCard(twoCards,'name: Old','hp: 5'),/changed/);
 assert.deepEqual([...p.processors.keys()].sort(),['dnd-compendium-entry','dnd-custom-hp-tracker','dnd-custom-sheet-launcher','dnd-hp-tracker','dnd-npc','dnd-player-character','dnd-sheet-launcher']);
 obsidian.MarkdownRenderer={render:async(app,markdown,el)=>el.createEl('p',{text:markdown})};
 for(const [id,title,section] of [['species-dragonborn','Dragonborn','Species'],['spell-animate-objects','Animate Objects','Spell effect'],['spell-acid-arrow','Acid Arrow','Spell effect'],['adventuring-gear-bedroll','Bedroll','Item details'],['creatures-aboleth','Aboleth','Stat block']]){
   const root=new Element();
   Element.prototype.querySelectorAll=()=>[];
   await p.processors.get('dnd-compendium-entry')(id,root,{sourcePath:'sample.md',addChild(){}});
   const card=root.children[0];
   if(id==='species-dragonborn')assert(card.walk().some(el=>el.textContent.includes('#### Breath Weapon\n\nWhen you take')));
   if(id==='spell-animate-objects')assert(card.walk().some(el=>el.textContent.includes('#### Using a Higher-Level Spell Slot') && el.textContent.includes('### Animated Object')));
   assert(root.walk().some(el=>el.textContent===title && el.classes.has('dndcustom-cs-char-name')));
   assert(root.walk().some(el=>el.textContent===section && el.classes.has('dndcustom-cs-section-hdr')));
 }
 delete Element.prototype.querySelectorAll;
 assert.equal(p.charCache.size,0);
 const hpEl=new Element();p.processors.get('dnd-hp-tracker')('charId:123\nmaxHp:31\ncurrentHp:31\ntempHp:0',hpEl,{});
 const amount=hpEl.walk().find(e=>e.classes.has('dndcustom-hp-amt-input'));amount.value='5';
 await hpEl.walk().find(e=>e.classes.has('dndcustom-hp-dmg-btn')).click();
 assert.equal(JSON.parse(p.pluginState.get('dnd-custom-hp-123')).current,26);
 const launcher=new Element();p.processors.get('dnd-sheet-launcher')('charId:123',launcher,{sourcePath:original.path});
 await launcher.walk().find(e=>e.classes.has('dndcustom-sheet-btn')).click();
 assert.equal(apiCalls,1);assert(Modal.last,'Full sheet opens');
 const fullText=Modal.last.contentEl.walk().map(e=>e.textContent).join(' ');
 for(const name of ['Quarterstaff','Cure Wounds','Alert','31'])assert(fullText.includes(name),'Missing full sheet data '+name);
 assert.equal(writes,0,'Opening a legacy sheet never rewrites notes');
 assert.equal(JSON.parse(p.pluginState.get('dnd-custom-hp-123')).max,31,'HP recovered correctly');
 await p.saveSettings();
 assert.equal(stored.__customRuntime.characters['123'].char.inventory.length,1);
 const reloaded=await start();offline=true;
 const offlineLauncher=new Element();reloaded.processors.get('dnd-sheet-launcher')('charId:123',offlineLauncher,{});
 await offlineLauncher.walk().find(e=>e.classes.has('dndcustom-sheet-btn')).click();
 assert.equal(apiCalls,1,'Offline reopening uses the complete saved character');
 assert.equal(reloaded.charCache.get('123').char.classSpells.length,1);
 assert.equal(JSON.parse(reloaded.pluginState.get('dnd-custom-hp-123')).current,26);
 const calls=apiCalls;await offlineLauncher.walk().find(e=>e.classes.has('dndcustom-refresh-btn')).click();
 assert.equal(apiCalls,calls+1);assert.equal(original.content,originalContent);assert.equal(writes,0);
 offline=false;
 await reloaded.importCharacter('123');assert.equal(writes,1);assert(files.has('Characters/Custom Importer/Test Monk.md'));
 const generated=files.get('Characters/Custom Importer/Test Monk.md').content;
 const header=generated.match(/^---\n([\s\S]*?)\n---/)[1];
 const keys=[...header.matchAll(/^([a-z_]+):/gm)].map(m=>m[1]).sort();
 assert.deepEqual(keys,['tags']);assert(header.includes('  - player-character'));
 assert(generated.includes('## Ability Scores')&&generated.includes('## Saving Throws')&&generated.includes('## Equipment')&&generated.includes('## Spells'),'Note content remains');assert.equal(original.content,originalContent);
// Re-importing tags-only notes updates them instead of creating duplicates.
 await reloaded.importCharacter('123');assert.equal(writes,2);
 const imported=files.get('Characters/Custom Importer/Test Monk.md');assert(imported);
 files.delete(imported.path);imported.path='Moved/Test Monk.md';files.set(imported.path,imported);
 await reloaded.importCharacter('123');assert.equal(writes,3);assert.equal(files.size,2);
 assert.equal(original.content,originalContent);
 // The data-only command also gets the ID from legacy widgets, with no properties.
 const writeCount=writes,callCount=apiCalls;
 await reloaded.commands.find(c=>c.id==='refresh-active-character-data').callback();
 assert.equal(apiCalls,callCount+1);assert.equal(writes,writeCount);
 const dashboard={path:'Dashboard.md',meta:{tags:['dashboard']},content:fence+'dnd-custom-sheet-launcher\ncharId:999\n'+fence+'\n'};
 files.set(dashboard.path,dashboard);assert.equal(await reloaded.findImportedNote('999'),null);
 dashboard.meta.tags=['player-character'];dashboard.content+=fence+'dnd-custom-sheet-launcher\ncharId:555\n'+fence+'\n';
 assert.equal(await reloaded.findImportedNote('555'),null,'Multi-character dashboards are never overwritten');
 const originalActive=await start(true);assert(!originalActive.processors.has('dnd-sheet-launcher'));assert(!originalActive.processors.has('dnd-hp-tracker'));
 reloaded.pluginState.set('dnd-custom-slots-123',JSON.stringify({'1':1}));
 reloaded.pluginState.set('dnd-custom-eq-123',JSON.stringify({quarterstaff:false}));
 reloaded.pluginState.set('dnd-custom-notes-123','session notes');
 reloaded.rollHistory.unshift({die:'d20',result:12,modifier:3,label:'Stealth'});
 await reloaded.saveSettings();const stateReload=await start();
 assert.equal(JSON.parse(stateReload.pluginState.get('dnd-custom-slots-123'))['1'],1);
 assert.equal(JSON.parse(stateReload.pluginState.get('dnd-custom-eq-123')).quarterstaff,false);
 assert.equal(stateReload.pluginState.get('dnd-custom-notes-123'),'session notes');
 assert.equal(stateReload.rollHistory[0].label,'Stealth');
 stateReload.rollHistory=[];await stateReload.saveSettings();assert.equal(stored.__customRuntime.rollHistory.length,0);

 // A native player-character block renders the real interactive sheet inside the note.
 const children=[];const host=new Element();const inlineSource='charId:123\nrefreshMode: data\nmaxHp:31\ncurrentHp:31\ntempHp:0';
 await stateReload.processors.get('dnd-player-character')(inlineSource,host,{addChild:c=>children.push(c)});
 assert(host.walk().some(e=>e.classes.has('dndcustom-cs-root')));
 assert(host.walk().some(e=>e.textContent==='Cure Wounds'));
 const currentHP=JSON.parse(stateReload.pluginState.get('dnd-custom-hp-123')).current;
 const inlineAmount=host.walk().find(e=>e.classes.has('dndcustom-cs-amt-input'));inlineAmount.value='1';
 await host.walk().find(e=>e.classes.has('dndcustom-cs-dmg-btn')).click();
 assert.equal(JSON.parse(stateReload.pluginState.get('dnd-custom-hp-123')).current,currentHP-1);
 const oldPopup=Modal.last;await host.walk().find(e=>e.textContent==='Open in window').click();assert.notEqual(Modal.last,oldPopup);
 const beforeRefresh=writes;await host.walk().find(e=>e.textContent==='Refresh').click();assert.equal(writes,beforeRefresh);
 children[0].onunload();assert(!host.walk().some(e=>e.classes.has('dndcustom-cs-root')),'Inline sheet is disposed on note unload');
 const ownedBlock='> [!player-character]\n> '+fence+'dnd-player-character\n> charId:123\n> refreshMode: note\n> '+fence+'\n';
 assert.equal(stateReload.characterIdFromText(ownedBlock,true),'123');
 assert.equal(stateReload.characterIdFromText(ownedBlock.replace('refreshMode: note','refreshMode: data'),true),null);
 assert.equal(stateReload.characterIdFromText(ownedBlock.replace('refreshMode: note','refreshMode: data')),'123');
 assert(generated.includes('> [!player-character]')&&generated.includes('dnd-player-character'));
 assert(!generated.includes('dnd-custom-sheet-launcher'),'New imports use one inline player stat block');
 const emptyHost=new Element();await stateReload.processors.get('dnd-player-character')('charId:0',emptyHost,{});
 assert(emptyHost.walk().some(e=>e.textContent.includes('Set charId')));
 const originalFetch=stateReload.fetchCharacter;let resolvePending;
 stateReload.fetchCharacter=()=>new Promise(resolve=>{resolvePending=resolve;});
 const lateChildren=[],lateHost=new Element();const pendingRender=stateReload.processors.get('dnd-player-character')(inlineSource,lateHost,{addChild:c=>lateChildren.push(c)});
 lateChildren[0].onunload();resolvePending(stateReload.charCache.get('123'));await pendingRender;
 assert(!lateHost.walk().some(e=>e.classes.has('dndcustom-cs-root')),'Unloaded notes cannot render after a late fetch');
 stateReload.fetchCharacter=originalFetch;
 const fallback=await start();fallback.fullCharacterIds.delete('123');fallback.charCache.delete('123');offline=true;
 const fallbackHost=new Element();await fallback.processors.get('dnd-player-character')(inlineSource,fallbackHost,{});
 assert(fallbackHost.walk().some(e=>e.classes.has('dndcustom-hp-widget')),'Explicit HP fallback works without the full profile');
 offline=false;await fallback.onunload();


 const converted=stateReload.formatImportedNote('---\ntags:\n  - player-character\n---\n# Hero\n\n'+'> [!player-character]\n> '+fence+'dnd-player-character\n> charId:123\n> refreshMode: note\n> '+fence+'\n## Backstory\nKeep my annotations.\n');
 assert(converted.includes('> > [!player-reference]- Imported character reference'),'Imported references are folded into the player block');
 assert(converted.includes('Keep my annotations.'),'Formatting preserves annotations');
 assert.equal(stateReload.formatImportedNote(converted),converted,'Formatting is idempotent');
 assert(converted.startsWith('---\ntags:\n  - player-character\n---'),'Only existing frontmatter is retained');
 assert(generated.includes('[!player-reference]-'),'Future imports use the same compact reference format');


 // Local adventuring management: slot derivation, separate free uses, rests and persistence.
 const manager=await start();
 const settings=manager.pluginSettings.inference;
 settings.profiles.push({...settings.profiles[0],id:'custom-local',name:'Local rules',output:1024});
 settings.activeId='custom-local';
 {
   const hero={id:994,name:'Private Name',inventory:[],classes:[{id:1,level:3,definition:{name:'Monk'},classFeatures:[
     {definition:{id:100,name:'Martial Arts'},levelScale:{dice:{diceString:'1d4'}}},
     {definition:{id:101,name:'Restoring Palm',description:'When you use Quick Combo, you can replace one strike with this feature without spending another Ki Point.'}},
     {definition:{id:102,name:'Improved combo',requiredLevel:11,description:'When using Quick Combo, replace each of the unarmed strikes with Restoring Palm without spending a Ki Point.'}},
     {definition:{id:103,name:'Extra sting',requiredLevel:11,description:'When using Quick Combo, use Sting with that strike without spending a Ki Point.'}}
   ]}],actions:{class:[
    {id:1,name:'Quick Combo',displayAsAttack:true,isMartialArts:true,snippet:'Spend 1 Ki point to make two unarmed strikes.'},
    {id:2,name:'Restoring Palm',componentId:101,description:'Spend 1 Ki point to restore hit points equal to your Martial Arts die plus your Wisdom modifier.'},
    {id:3,name:'Sting',componentId:103,description:'When you hit, spend 1 Ki point to deal extra damage equal to your Martial Arts die plus your Wisdom modifier. Once per turn.'}
   ]}};
   const rules=manager.characterRules,data={char:hero,stats:rules.stats(hero)};
   const actions=()=>manager.characterActions(rules.effectiveCharacter(hero),data.stats);
   const combo=()=>actions().find(a=>a.id==='class:1');
   let calls=0;
   const plugins=manager.app.plugins;
   manager.app.plugins={getPlugin:id=>{
     assert.equal(id,'ai-engine');
     return {api:{version:2,connect:options=>{
       assert.equal(options.localOnly,true);assert.equal(options.profile.id,manager.pluginSettings.inference.activeId);assert.equal(options.clientId,"dndbeyond-importer-custom");
       return {complete:async (messages,opts)=>{
         assert.equal(opts.structured,true);
         calls++;assert(!JSON.stringify(messages).includes('Private Name'));return '{"accepted":[1]}';
       }};
     }}};
   }};
   await manager.enrichFeatures(hero);
   assert.equal(calls,1);assert.equal(combo().links[0].limit,1);
   await manager.enrichFeatures(hero);assert.equal(calls,1);
   const plan={id:'class:1',name:'Quick Combo',strikes:2,hasEffect:true,resourceKey:'monk',target:'class:2'};
   manager.cardUse(data,plan,'linked');assert.throws(()=>manager.cardUse(data,plan,'linked'),/Limit/);
   manager.cardUse(data,plan,'attack');assert.equal(manager.localSession(data).state.resources.monk.used,1);
   manager.cardUse(data,plan,'reset');
   hero.classes[0].level=11;manager.app.plugins=plugins;
   await manager.enrichFeatures(hero);
   assert.equal(combo().links.find(x=>x.kind==='replace').limit,2);
   plan.target='class:3';
   manager.cardUse(data,plan,'attack');manager.cardUse(data,plan,'linked');
   assert.equal(manager.localSession(data).state.pendingUses[plan.id].taken,1);
   assert.throws(()=>manager.cardUse(data,plan,'linked'),/Limit/);
   assert.equal(manager.localSession(data).state.resources.monk.used,2);
   hero.classes[0].level=3;hero.classes[0].classFeatures[1].definition.description='No replacement.';
   assert.equal(combo().links,undefined);
   hero.actions.class[2].description=hero.actions.class[2].description.replace('When you hit,','When you hit a creature with an unarmed strike,');
   assert.equal(combo().links[0].cost,1);
   manager.cardUse(data,plan,'reset');
   assert.throws(()=>manager.cardUse(data,plan,'linked'),/Not enough/);
   manager.restLocalCharacter(data,'short');
   manager.cardUse(data,plan,'attack');
   manager.cardUse(data,plan,'linked');
   assert.equal(manager.localSession(data).state.resources.monk.used,2);
   assert.equal(manager.localSession(data).state.pendingUses[plan.id].taken,1);
   manager.cardUse(data,plan,'effect');
   assert.equal(manager.localSession(data).state.pendingUses[plan.id].taken,2);
   console.log('PASS: isolated AI decisions, caching, level gates, replacement and hit costs.');
 }

 const adventurer={char:{id:900,classes:[{id:1,level:3,definition:{name:'Monk',canCastSpells:false,hitDice:8}},{id:2,level:1,definition:{name:'Cleric',canCastSpells:true,hitDice:8,spellRules:{levelSpellSlots:[[],[2,0,0,0,0,0,0,0,0]]}}}],spellSlots:[{level:1,available:0,used:0}],classSpells:[{characterClassId:2,spells:[{id:1,prepared:true,definition:{name:'Bless',level:1,concentration:true}},{id:2,prepared:false,definition:{name:'Command',level:1}}]}],spells:{feat:[{id:3,definition:{name:'Healing Word',level:1},limitedUse:{maxUses:1,numberUsed:0,resetType:2}}]}},stats:{con:14},pb:2};
 manager.pluginState.set('dnd-custom-hp-900',JSON.stringify({max:31,current:10,temp:5,dsS:1,dsF:1}));
 let local=manager.localSession(adventurer);assert.equal(local.profile.slotMax[1],2,'Recover slots from Cleric table despite empty summary');
 let bless=local.profile.spells.find(s=>s.spell.definition.name==='Bless').key,command=local.profile.spells.find(s=>s.spell.definition.name==='Command').key,free=local.profile.spells.find(s=>s.spell.definition.name==='Healing Word').key;
 assert.throws(()=>manager.castLocalSpell(adventurer,command,'slot:1'),/Prepare/);
 manager.castLocalSpell(adventurer,bless,'slot:1');local=manager.localSession(adventurer);assert.equal(local.used[1],1);assert.equal(local.state.concentration.name,'Bless');
 manager.castLocalSpell(adventurer,free,'free');local=manager.localSession(adventurer);assert.equal(local.used[1],1,'Free cast does not spend a slot');assert.equal(local.state.freeUsed[free],1);assert.equal(local.state.undo.state.freeUsed[free],undefined,'Undo snapshot precedes mutation');
 assert.throws(()=>manager.castLocalSpell(adventurer,free,'free'),/No free uses/);
 manager.castLocalSpell(adventurer,bless,'slot:1');assert.throws(()=>manager.castLocalSpell(adventurer,bless,'slot:1'),/No slot/);
 local=manager.localSession(adventurer);local.state.resources.monk.used=3;local.state.resources.other={name:'Long feature',max:1,used:1,reset:'long'};local.state.prepared[command]=true;manager.saveLocalSession(adventurer,local);
 manager.restLocalCharacter(adventurer,'short');local=manager.localSession(adventurer);assert.equal(local.used[1],2,'Short Rest preserves Cleric slots');assert.equal(local.state.resources.monk.used,0);assert.equal(local.state.resources.other.used,1);assert.equal(local.state.freeUsed[free],1,'Long-rest free cast stays spent');
 manager.spendLocalHitDie(adventurer,'1');local=manager.localSession(adventurer);assert.equal(local.state.hitDice['1'],1);assert(manager.readTracker('dnd-custom-hp-900',{}).current>10);
 manager.restLocalCharacter(adventurer,'long');local=manager.localSession(adventurer);assert.equal(Object.keys(local.used).length,0);assert.equal(local.state.freeUsed[free],0);assert.equal(local.state.hitDice['1'],0);assert.equal(local.state.resources.other.used,0);assert.equal(local.state.concentration,null);
 const restedHP=manager.readTracker('dnd-custom-hp-900',{});assert.equal(restedHP.current,31);assert.equal(restedHP.temp,0);assert.equal(restedHP.dsF,0);
 assert.equal(local.state.prepared[command],true,'Rests preserve spell choices');
 adventurer.char.classSpells[0].spells.reverse();assert.equal(manager.localSession(adventurer).profile.spells.find(s=>s.spell.definition.name==='Command').key,command,'Preparation keys survive list reorder');
 await manager.saveSettings();const reopenedManager=await start();
 assert.equal(reopenedManager.pluginSettings.inference.activeId,'custom-local');
 assert.equal(reopenedManager.pluginSettings.inference.profiles.find(p=>p.id==='custom-local').output,1024);
 assert.equal(reopenedManager.localSession(adventurer).state.prepared[command],true,'Local preparation survives reload');

 // Slot capacities are read-only and follow the class progression on level changes.
 const stale=manager.localSession(adventurer);stale.state.slotMax={1:99,9:20};manager.saveLocalSession(adventurer,stale);
 assert.equal(manager.localSession(adventurer).state.slotMax[1],undefined,'Old capacity overrides are ignored');
 adventurer.char.spellSlots=[{level:1,max:99}];assert.equal(manager.spellProfile(adventurer.char).slotMax[1],2,'Class progression wins over stale summary totals');
 adventurer.char.classes[1].definition.spellRules.levelSpellSlots[3]=[4,2,0,0,0,0,0,0,0];adventurer.char.classes[1].level=3;
 const leveled=manager.spellProfile(adventurer.char);assert.equal(leveled.slotMax[1],4);assert.equal(leveled.slotMax[2],2);assert.equal(leveled.slotMax[3],undefined,'No higher spell-level slots are invented');
 {
   const test=JSON.parse(JSON.stringify(adventurer));test.char.id=908;
   test.char.actions={class:[{id:11,name:'Rage',limitedUse:{maxUses:2,numberUsed:1,resetType:2}},
     {id:12,name:'Action Surge',limitedUse:{maxUses:1,resetType:1}}]};
   const read=()=>manager.localSession(test);
   const flurry={id:'class:3',name:'Flurry of Blows',resourceKey:'monk',strikes:2,hasAttack:true,hasEffect:true};
   const start=read();start.state.resources.monk.used=2;manager.saveLocalSession(test,start);
   const roll=step=>manager.cardUse(test,flurry,step);
   roll('attack');assert.equal(read().state.resources.monk.used,3);
   const taken=()=>read().state.pendingUses[flurry.id]?.taken||0;
   assert.equal(taken(),0);
   roll('attack');assert.equal(taken(),0);
   roll('effect');assert.equal(taken(),1);
   roll('attack');assert.equal(taken(),1);
   roll('effect');assert.equal(taken(),2);
   assert.throws(()=>roll('effect'),/Reset/);
   assert.throws(()=>roll('attack'),/Reset/);
   roll('reset');assert.equal(taken(),0);
   assert.equal(read().state.resources.monk.used,3);
   const combo={id:'race:55',name:'Combo',strikes:3,hasAttack:true};
   for(let i=1;i<=3;i++){
     manager.cardUse(test,combo,'attack');
     assert.equal(read().state.pendingUses[combo.id].taken,i);
   }
   assert.throws(()=>manager.cardUse(test,combo,'attack'),/Reset/);
   assert.throws(()=>roll('attack'),/Not enough/);
   const use=id=>manager.cardUse(test,{id,resourceKey:'action:'+id,name:id},'use');
   use('class:11');use('class:12');
   assert.throws(()=>use('class:11'),/Not enough/);
   manager.restLocalCharacter(test,'short');
   assert.equal(read().state.resources.monk.used,0);
   assert.throws(()=>use('class:11'),/Not enough/);
   use('class:12');
   const spell=read().profile.spells.find(x=>x.key===bless);
   const choices=()=>Array.from(manager.spellChoices(read(),spell),c=>[c.value,c.left]);
   assert.deepEqual(choices(),[['slot:1',4],['slot:2',2]]);
   const plan={id:'spell:'+bless,spellKey:bless,source:'slot:2',hasAttack:true,hasEffect:true};
   manager.cardUse(test,plan,'use');manager.cardUse(test,plan,'attack');manager.cardUse(test,plan,'effect');
   assert.deepEqual(choices(),[['slot:1',4],['slot:2',1]]);
   manager.cardUse(test,plan,'attack');manager.cardUse(test,plan,'effect');
   assert.deepEqual(choices(),[['slot:1',4],['slot:2',0]]);
   assert.throws(()=>manager.cardUse(test,plan,'attack'),/No slot/);
   assert.deepEqual(Array.from(manager.spellChoices(read(),{spell:{definition:{level:2}}}),c=>c.left),[0]);
   manager.restLocalCharacter(test,'long');use('class:11');
   assert.deepEqual(choices(),[['slot:1',4],['slot:2',2]]);
   console.log('PASS: shared Ki, outcome counters, multi-attack reset, limited actions, separate slot levels and exhaustion.');
 }
 adventurer.char.classes[1].level=1;


 // Edition / user-preference recovery and local spell preparation limits.
 const legacyChar=JSON.parse(fs.readFileSync(path.join(root,'tests','legacy-monk-cleric.json'),'utf8'));legacyChar.id=901;
 const legacyData={char:legacyChar,stats:{str:8,dex:17,con:14,int:10,wis:15,cha:8},pb:2};
 let legacyLocal=manager.localSession(legacyData);for(const die of legacyLocal.profile.hitDice)legacyLocal.state.hitDice[die.key]=die.max;
 manager.saveLocalSession(legacyData,legacyLocal);manager.pluginState.set('dnd-custom-hp-901',JSON.stringify({max:31,current:10,temp:0,dsS:0,dsF:0}));
 manager.restLocalCharacter(legacyData,'long');legacyLocal=manager.localSession(legacyData);assert.equal(Object.values(legacyLocal.state.hitDice).reduce((n,x)=>n+x,0),2,'2014 rest recovers half of total Hit Dice');
 legacyChar.preferences={longRestType:2};for(const die of legacyLocal.profile.hitDice)legacyLocal.state.hitDice[die.key]=die.max;manager.saveLocalSession(legacyData,legacyLocal);manager.restLocalCharacter(legacyData,'long');assert.equal(Object.values(manager.localSession(legacyData).state.hitDice).reduce((n,x)=>n+x,0),0,'DDB full recovery setting overrides legacy classes');
 const classId=legacyChar.classes[1].id;legacyChar.classSpells=[{characterClassId:classId,spells:[1,2,3,4].map((n)=>({id:100+n,prepared:n<4,definition:{id:100+n,name:'Fixture spell '+n,level:1}}))}];
 const checkPrepared=count=>{
   const session=manager.localSession(legacyData);
   const caster=session.profile.spells.find(x=>x.spell.definition.name==='Fixture spell 1').sourceId;
   const summary=manager.preparationSummary(legacyData,session,caster);
   assert.equal(summary.known.length,count);assert.equal(summary.limit,3);
 };
 checkPrepared(3);
 const fourth=manager.localSession(legacyData).profile.spells.find(x=>x.spell.definition.name==='Fixture spell 4').key;
 assert.throws(()=>manager.setLocalPrepared(legacyData,fourth,true),/prepare 3/,'Cleric preparation maximum enforced');
 const first=manager.localSession(legacyData).profile.spells.find(x=>x.spell.definition.name==='Fixture spell 1').key;manager.setLocalPrepared(legacyData,first,false);checkPrepared(2);manager.setLocalPrepared(legacyData,fourth,true);checkPrepared(3);assert(manager.localSession(legacyData).state.prepared[fourth]);
 const domain=manager.localSession(legacyData).profile.spells.find(x=>x.spell.definition.name==='Bless').key;assert.throws(()=>manager.setLocalPrepared(legacyData,domain,false),/always available/i);
 const reference=manager.formatImportedNote('| HP | AC | Speed | Initiative | Proficiency Bonus |\n|---|---|---|---|---|\n| 31 / 31 | 13 | 30 ft | +3 | +2 |\n',legacyChar);assert(reference.includes('| 31 / 31 | 15 | 40 ft | +3 | +2 |'),'New imported reference uses corrected AC/speed');
 console.log('PASS: edition / DDB rest preferences, preparation maximums, domain spell locking and generated reference accuracy.');


 // First opening can use a verified spell bootstrap cache without network access.
 const bootstrapChar=JSON.parse(fs.readFileSync(path.join(root,'tests','legacy-monk-cleric.json'),'utf8'));bootstrapChar.id=902;delete bootstrapChar._customSupplement;
 const signature=bootstrapChar.classes.filter(c=>c.definition.canCastSpells||c.subclassDefinition?.canCastSpells).map(c=>c.id+':'+c.level+':'+(c.subclassDefinition?.id||c.definition.id)).join('|');
 const seed={signature,status:'complete',classes:[{characterClassId:bootstrapChar.classes[1].id,level:1,prepared:[{id:77,alwaysPrepared:true,definition:{id:77,name:'Cached domain spell',level:1}}],known:[]}]};
 manager.app.vault.adapter={read:async p=>{assert(p.endsWith('/spell-cache.json'));return JSON.stringify({version:1,characters:{902:seed}});}};
 const networkBefore=apiCalls;await manager.enrichCharacter(bootstrapChar);assert.equal(apiCalls,networkBefore,'Bootstrap cache avoids network');assert.equal(bootstrapChar._customSupplement.classes[0].prepared[0].definition.name,'Cached domain spell');
 delete manager.app.vault.adapter;
 console.log('PASS: verified spell-cache bootstrap supports offline initial opening.');


 // Completed Short Rest commits its preview atomically; Undo retains the pre-preview state.
 const draftChar=JSON.parse(fs.readFileSync(path.join(root,'tests','legacy-monk-cleric.json'),'utf8'));draftChar.id=904;
 const draftData={char:draftChar,stats:{str:8,dex:17,con:14,int:10,wis:15,cha:8},pb:2};
 const beforeRest={max:31,current:10,temp:0,dsS:0,dsF:0,log:[]};manager.pluginState.set('dnd-custom-hp-904',JSON.stringify(beforeRest));manager.pluginState.set('dnd-custom-slots-904',JSON.stringify({1:1}));
 const draftLocal=manager.localSession(draftData);draftLocal.state.resources.monk.used=2;manager.saveLocalSession(draftData,draftLocal);
 const preview={hp:{...beforeRest,current:16},hitDice:{[draftChar.classes[0].id]:1,[draftChar.classes[1].id]:0},rolls:['Fixture Monk die healing']};
 assert.equal(manager.readTracker('dnd-custom-hp-904',{}).current,10,'Constructing a rest preview does not change HP');
 manager.restLocalCharacter(draftData,'short',preview);
 const finished=manager.localSession(draftData);assert.equal(manager.readTracker('dnd-custom-hp-904',{}).current,16);assert.equal(finished.state.hitDice[draftChar.classes[0].id],1);assert.equal(finished.used[1],1,'Normal slots stay spent');assert.equal(finished.state.resources.monk.used,0);assert.equal(JSON.parse(finished.state.undo.hp).current,10,'Undo captures HP before preview commit');assert.equal(Object.keys(finished.state.undo.state.hitDice).length,0,'Undo captures unspent dice');
 console.log('PASS: transactional Short Rest preview commit, normal-slot preservation and pre-rest Undo snapshot.');

 await manager.onunload();await reopenedManager.onunload();
 console.log('PASS: slot derivation, preparation, casting/exhaustion, free uses, concentration, short/long rests, Ki/Focus, Hit Dice, undo snapshots and reload persistence.');


 // Upstream import input formats and all four generated-note include switches.
 const urlImporter=await start();
 await urlImporter.importCharacter('https://www.dndbeyond.com/characters/123/ShareToken');
 await urlImporter.importCharacter('https://www.dndbeyond.com/characters/123');
 await assert.rejects(()=>urlImporter.importCharacter('invalid-character-input'),/Invalid/);
 for(const name of ['includeSpells','includeEquipment','includeFeatures','includeBackstory'])urlImporter.pluginSettings[name]=false;
 await urlImporter.importCharacter('123');
 const stripped=[...files.values()].find(f=>f.path==='Moved/Test Monk.md').content;
 for(const heading of ['## Spells','## Equipment','## Features & Traits','## Backstory & Notes'])assert(!stripped.includes(heading),'Include switch removes '+heading);
 await urlImporter.onunload();
 console.log('PASS: original full/short URLs, bare IDs, invalid-input handling, and all four note include switches.');

 for(const instance of [p,reloaded,originalActive,stateReload])await instance.onunload();
 console.log('PASS: old/new widgets, complete sheet rendering, correct HP, persistent profiles/HP/slots/equipment/notes, offline reload, failed refresh, original-note preservation, and original-plugin coexistence.');
})().catch(e=>{console.error(e);process.exitCode=1;});
