'use strict';
const {MarkdownRenderChild, Notice, parseYaml, stringifyYaml}=require('obsidian');

const folders={
  species:'Character Options/Species', creature:'Creatures', items:'Items',
  spells:'Spells', feats:'Character Options/Feats', conditions:'Rules'
};
const abilities=['str','dex','con','int','wis','cha'];
const skills={
  Acrobatics:'dex','Animal Handling':'wis',Arcana:'int',Athletics:'str',Deception:'cha',
  History:'int',Insight:'wis',Intimidation:'cha',Investigation:'int',Medicine:'wis',
  Nature:'int',Perception:'wis',Performance:'cha',Persuasion:'cha',Religion:'int',
  'Sleight of Hand':'dex',Stealth:'dex',Survival:'wis'
};
const sections={
  Identity:[['name','Name or alias'],['portrait','Portrait (vault path)'],['species','Species'],['lineage','Ancestry / lineage'],['class','Class / subclass'],['level','Level'],['role','Role / faction'],['creature','Creature profile']],
  Combat:[['ac','AC'],['speed','Speed'],['initiative','Initiative modifier'],['turn','Initiative result'],['pb','Proficiency bonus'],['hp','Current HP'],['maxHp','Max HP'],['tempHp','Temporary HP'],['damage','Outstanding damage'],['exhaustion','Exhaustion'],['hitDice','Hit dice']],
  Abilities:abilities.map(key=>[key,key.toUpperCase()]),
  Actions:[['actions','Actions'],['bonusActions','Bonus actions'],['reactions','Reactions'],['otherActions','Other'],['resources','Limited uses / resources']],
  Spells:[['spells','Spells'],['spellAttack','Spell attack bonus'],['spellDC','Save DC'],['slots','Spell slots by level'],['concentration','Concentration']],
  Inventory:[['items','Items'],['equipment','Equipped gear and attunement'],['currency','Currency']],
  'Features & Traits':[['traits','Traits'],['feats','Feats'],['defenses','Resistances, immunities and vulnerabilities'],['senses','Senses'],['languages','Languages'],['proficiencies','Armor, tools and other proficiencies'],['exceptions','DM exceptions to inherited traits']],
  Background:[['background','Background'],['alignment','Alignment'],['attitude','Relationship'],['location','Last seen'],['appearance','Appearance'],['goals','Motivations and bonds']],
  Notes:[['notes','Session notes and clues']],
  Extras:[['extras','Companions, mounts and familiars']]
};
const numeric=new Set(['ac','initiative','turn','pb','spellAttack','spellDC','hp','maxHp','tempHp','damage','exhaustion',...abilities]);
const longFields=new Set(['otherActions','extras','actions','bonusActions','reactions','resources','traits','exceptions','defenses','notes','appearance','goals','equipment','background']);
const signed=value=>value==null?'?':value>=0?'+'+value:String(value);
const modifier=(data,key)=>data[key]==null?null:Math.floor((data[key]-10)/2);
function proficiency(data){
  const level=Number(data.level);
  return data.pb??(Number.isInteger(level)&&level>=1&&level<=20?Math.ceil(level/4)+1:null);
}
function checkBonus(data,key,ability){
  const override=data.bonuses?.[key];
  if(Number.isInteger(override))return override;
  const base=modifier(data,ability);
  const rank=data.training?.[key]||0;
  if(base==null||rank&&proficiency(data)==null)return null;
  return base+(rank?rank*proficiency(data):0);
}
const multiple=new Set(['items','spells','feats','conditions']);
const list=value=>[...new Set((Array.isArray(value)?value:String(value??'').split(/[;\n]/)).map(v=>String(v).trim()).filter(Boolean))];
const clean=s=>s.replace(/\r\n/g,'\n').trim();

function validate(data){
  for(const key of numeric){
    if(data[key]==null)continue;
    if(!Number.isSafeInteger(data[key])||(!['initiative','turn','spellAttack'].includes(key)&&data[key]<0))throw Error('Check the number for '+key+'.');
  }
  if(data.hp!=null&&data.maxHp!=null&&data.hp>data.maxHp)throw Error('Current HP exceeds maximum HP.');
  if(data.hp!=null&&data.damage)throw Error('Use either current HP or outstanding damage.');
  if(data.exhaustion>6)throw Error('Exhaustion ranges from 0 to 6.');
}
function adjust(data,amount){
  if(!Number.isSafeInteger(amount)||!amount)throw Error('Enter a positive whole number.');
  if(amount>0){
    const absorbed=Math.min(amount,data.tempHp||0);
    if(absorbed)data.tempHp-=absorbed;
    amount-=absorbed;
  }
  if(data.hp!=null)data.hp=Math.max(0,Math.min(data.maxHp??Infinity,data.hp-amount));
  else data.damage=Math.max(0,(data.damage||0)+amount);
}

// Match the rendered source before writing. A moved or stale view must never edit a different NPC.
function replaceCard(text,source,next,line){
  const fence=/^([ \t]*(?:>[ \t]*)*)(\x60{3,}|~{3,})dnd-npc[ \t]*\r?\n([\s\S]*?)^\1\2[ \t]*(?=\r?$)/gm;
  const matches=[];
  for(const match of text.matchAll(fence)){
    const [,prefix,marker,body]=match;
    const plain=body.split(/\r?\n/).map(row=>row.startsWith(prefix)?row.slice(prefix.length):row).join('\n');
    if(clean(plain)!==clean(source))continue;
    const start=match.index+match[0].indexOf('\n')+1;
    const startLine=text.slice(0,match.index).split('\n').length-1;
    matches.push({start,end:start+body.length,prefix,startLine,marker});
  }
  const hit=matches.length===1?matches[0]:matches.find(m=>m.startLine===line);
  if(!hit)throw Error('Card changed or is ambiguous. Reopen the note and retry.');
  const newline=text.includes('\r\n')?'\r\n':'\n';
  const body=next.trimEnd().split(/\r?\n/).map(row=>hit.prefix+row+newline).join('');
  return text.slice(0,hit.start)+body+text.slice(hit.end);
}
function catalog(app){
  const result={};
  const files=app.vault.getMarkdownFiles().filter(f=>f.path.startsWith('Compendium/'));
  for(const [key,folder] of Object.entries(folders)){
    result[key]=files.filter(f=>f.path.startsWith('Compendium/'+folder+'/')&&
      (key!=='conditions'||/ Condition$/.test(f.basename))).sort((a,b)=>a.basename.localeCompare(b.basename));
  }
  return result;
}
function element(parent,tag,text,cls){
  const node=parent.ownerDocument.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  parent.append(node);
  return node;
}
function button(parent,label,callback){
  const b=element(parent,'button',label);
  b.type='button';
  b.className='dndcustom-session-button';
  b.onclick=async event=>{
    event.stopPropagation();
    b.disabled=true;
    try{await callback();}catch(error){new Notice(error.message);}
    finally{b.disabled=false;}
  };
  return b;
}
function edit(root,data,index,save,cancel,active){
  root.replaceChildren();
  const bar=element(root,'div',null,'npc-line npc-edit-bar');
  element(bar,'strong',data.name||'???');
  const form=element(root,'div',null,'npc-editor');
  const inputs=new Map(),training=[],attacks=[];
  function group(title,open){
    const details=element(form,'details');
    details.open=open;
    element(details,'summary',title,'dndcustom-cs-section-hdr');
    return element(details,'div',null,'dnd-npc-form');
  }
  function field(parent,title,value,type='text'){
    const label=element(parent,'label',title,type==='textarea'?'npc-wide':'');
    const input=element(label,type==='textarea'?'textarea':'input');
    if(type!=='textarea')input.type=type;
    input.placeholder=type==='number'?'?':'???';
    input.value=value??'';
    return input;
  }
  for(const [title,fields] of Object.entries(sections)){
    const panel=group(title,['Identity','Combat','Abilities',active].includes(title));
    for(const [key,label] of fields){
      const many=multiple.has(key);
      const value=many?list(data[key]).join('; '):data[key];
      const input=field(panel,label,value,numeric.has(key)?'number':longFields.has(key)?'textarea':'text');
      inputs.set(key,input);
      if(many){
        input.parentElement.classList.add('npc-wide');
        input.placeholder='Separate names with semicolons';
      }
      if(index[key]){
        const options=element(input.parentElement,'datalist');
        options.id='npc-'+crypto.randomUUID();
        const suggest=()=>{
          const prefix=many?input.value.slice(0,input.value.lastIndexOf(';')+1):'';
          options.replaceChildren();
          for(const file of index[key])element(options,'option').value=(prefix?prefix+' ':'')+file.basename;
        };
        input.setAttribute('list',options.id);
        input.addEventListener('focus',suggest);
        if(many)input.addEventListener('input',suggest);
      }
    }
    if(title==='Combat')element(panel,'small','Leave initiative and proficiency blank to use Dexterity and level. Entering max HP deducts tracked damage unless current HP is supplied.','npc-wide');
    if(title==='Combat')inputs.get('hitDice').placeholder='4d8';
    if(title==='Spells'){
      inputs.get('slots').placeholder='4, 3, 2';
      element(panel,'small','Enter maximum slots from level 1 onward, separated by commas. Use 0 for skipped levels.','npc-wide');
    }
    if(title==='Abilities'){
      const checks=group('Saving throws & skills',false);
      element(checks,'small','Select training or enter a final bonus to override the calculation.','npc-wide');
      for(const key of [...abilities,...Object.keys(skills)]){
        const row=element(checks,'div',null,'npc-wide npc-training');
        const name=skills[key]||key;
        const label=skills[key]?key+' ('+name.toUpperCase()+')':key.toUpperCase()+' save';
        element(row,'span',label);
        const select=element(row,'select');
        select.setAttribute('aria-label',label+' proficiency');
        const ranks=skills[key]?['Untrained','Proficient','Expertise']:['Untrained','Proficient'];
        ranks.forEach((rank,i)=>{element(select,'option',rank).value=String(i);});
        select.value=String(data.training?.[key]||0);
        const input=element(row,'input');
        input.type='number';input.placeholder='Auto';input.value=data.bonuses?.[key]??'';
        input.setAttribute('aria-label',label+' total bonus');
        training.push({key,select,input});
      }
    }
    if(title==='Actions'){
      const rows=element(panel,'div',null,'npc-wide');
      function addAttack(attack={}){
        const row=element(rows,'div',null,'npc-attack');
        const name=field(row,'Attack',attack.name);
        const bonus=field(row,'To hit',attack.bonus,'number');
        const damage=field(row,'Damage',attack.damage);
        damage.placeholder='1d6+3';
        button(row,'Remove',()=>row.remove());
        attacks.push({row,name,bonus,damage});
      }
      for(const attack of data.attacks||[])addAttack(attack);
      button(panel,'Add attack',()=>addAttack());
    }
  }
  button(bar,'Save changes',async()=>{
    const next={...data};
    for(const [key,input] of inputs){
      if(input.validity.badInput)throw Error('Check '+key+'.');
      const value=input.value.trim();
      if(!value)delete next[key];
      else next[key]=numeric.has(key)?Number(value):multiple.has(key)?list(value):value;
    }
    if(next.hitDice!==data.hitDice)delete next.spentHitDice;
    const slots=slotCounts(next.slots);
    if(slots.length)next.spentSlots=slots.map((max,i)=>Math.min(max,data.spentSlots?.[i]??0));
    else delete next.spentSlots;
    next.training={};next.bonuses={};
    for(const {key,select,input} of training){
      if(Number(select.value))next.training[key]=Number(select.value);
      if(input.validity.badInput||input.value&&!Number.isSafeInteger(input.valueAsNumber))throw Error('Check the bonus for '+key+'.');
      if(input.value)next.bonuses[key]=input.valueAsNumber;
    }
    next.attacks=[];
    for(const {row,name,bonus,damage} of attacks){
      if(!row.parentElement)continue;
      if(!name.value.trim()||bonus.validity.badInput||bonus.value&&!Number.isSafeInteger(bonus.valueAsNumber))throw Error('Enter an attack name and check its bonus.');
      if(damage.value.trim())diceParts(damage.value);
      next.attacks.push({name:name.value.trim(),bonus:bonus.value?bonus.valueAsNumber:null,damage:damage.value.trim()});
    }
    for(const key of ['training','bonuses','attacks'])if(!Object.keys(next[key]).length)delete next[key];
    if(next.hp==null)validate(next);
    if(next.hp==null&&next.maxHp!=null)next.hp=Math.max(0,next.maxHp-(next.damage||0));
    if(next.hp!=null)delete next.damage;
    await save(next);
  }).classList.add('mod-cta');
  button(bar,'Cancel',cancel);
}
function slotCounts(value){
  if(!value&&value!==0)return [];
  const counts=String(value).split(',').map(n=>n.trim());
  if(counts.length>9||counts.some(n=>!/^\d$/.test(n)))throw Error('Enter up to nine slot counts, such as 4, 3, 2.');
  return counts.map(Number);
}
function diceParts(expression){
  const match=String(expression).replace(/\s/g,'').match(/^(\d{1,2})d(\d{1,3})([+-]\d{1,4})?$/i);
  if(!match||+match[1]<1||+match[2]<2)throw Error('Enter damage dice such as 1d6+3.');
  return {count:+match[1],sides:+match[2],bonus:Number(match[3]||0)};
}
function restControls(overview,data,hp,save){
  const tools=element(overview,'div',null,'dndcustom-rest-tools');
  const preview=element(overview,'div');
  const pool=String(data.hitDice||'').trim().match(/^(\d{1,2})d(4|6|8|10|12|20)$/i);
  const con=modifier(data,'con');
  function begin(long){
    preview.replaceChildren();
    const draft={...data};
    const title=long?'Long Rest':'Short Rest';
    element(preview,'strong',title);
    const status=element(preview,'div',null,'dndcustom-session-status');
    const cancel=()=>preview.replaceChildren();
    if(hp===0){
      status.textContent='At least 1 HP is required to rest.';
      button(preview,'Close',cancel);
      return;
    }
    if(long){
      if(data.maxHp!=null)draft.hp=data.maxHp;
      delete draft.damage;
      delete draft.concentration;
      draft.tempHp=0;
      draft.spentHitDice=0;
      if(data.slots)draft.spentSlots=slotCounts(data.slots).map(()=>0);
      if(data.exhaustion)draft.exhaustion--;
      status.textContent=(data.maxHp!=null?'Restore HP to '+data.maxHp+'. ':'Clear tracked damage. ')+
        'Recover all hit dice and spell slots. Clear temporary HP and concentration.'+
        (data.exhaustion?' Reduce exhaustion to '+draft.exhaustion+'.':'');
      if(data.maxHp==null&&data.hp!=null){
        status.textContent='Enter max HP before restoring current HP.';
        button(preview,'Close',cancel);
        return;
      }
    }else{
      if(!pool||con==null||data.maxHp==null){
        status.textContent='Enter max HP, CON and a hit dice pool such as 4d8 to preview healing.';
        button(preview,'Close',cancel);
        return;
      }
      draft.hp=hp;
      delete draft.damage;
      draft.spentHitDice??=0;
      const rolls=[];
      const spend=button(preview,'Spend & heal',()=>{
        const die=1+Math.floor(Math.random()*Number(pool[2]));
        draft.spentHitDice++;
        draft.hp=Math.min(data.maxHp,draft.hp+Math.max(1,die+con));
        rolls.push(die+signed(con));
        update();
      });
      function update(){
        status.textContent='HP '+draft.hp+' / '+data.maxHp+' · '+(Number(pool[1])-draft.spentHitDice)+'d'+pool[2]+' available'+(rolls.length?' · Rolls '+rolls.join(', '):'');
        spend.disabled=draft.spentHitDice>=Number(pool[1])||draft.hp>=data.maxHp;
      }
      update();
    }
    const controls=element(preview,'div',null,'dndcustom-session-line');
    button(controls,'Finish '+title,()=>save(draft));
    button(controls,'Cancel',cancel);
  }
  button(tools,'Short Rest',()=>begin(false));
  button(tools,'Long Rest',()=>begin(true));
}
function render(plugin,compendium,source,el,context){
  const app=plugin.app;
  let data;
  try{
    data=parseYaml(source)||{};
    if(typeof data==='string')data={name:data};
    if(typeof data!=='object'||Array.isArray(data))throw Error('Start with name: followed by the NPC name.');
    for(const key of numeric)if(/^\?+$/.test(data[key]))delete data[key];
    validate(data);
    slotCounts(data.slots);
    if(data.attacks!=null&&(!Array.isArray(data.attacks)||data.attacks.some(a=>!a?.name||a.bonus!=null&&!Number.isSafeInteger(a.bonus))))throw Error('Check attack names and bonuses.');
  }catch(error){element(el,'p','Check NPC fields \u2014 '+error.message);return;}
  const index=catalog(app);
  const children=[];
  const cardContext={
    sourcePath:context.sourcePath,
    addChild(child){context.addChild(child);children.push(child);}
  };
  const frame=element(el,'div',null,'dnd-npc-frame dnd-book');
  frame.setAttribute('role','group');
  frame.setAttribute('aria-label','Editable NPC character sheet');
  const sheet=element(frame,'div',null,'dnd-npc dndcustom-mm-view dndcustom-cs-root dnd-book');
  const root=element(sheet,'div',null,'dndcustom-mm-flow');
  let pending=false;
  const save=async next=>{
    if(pending)throw Error('Please wait for the previous change to save.');
    validate(next);
    const file=app.vault.getAbstractFileByPath(context.sourcePath);
    if(!file)throw Error('Reopen the note before editing.');
    const line=context.getSectionInfo?.(el)?.lineStart;
    if(!next.id)next.id=crypto.randomUUID();
    if(next.hp>0){delete next.successes;delete next.failures;}
    plugin.npcViews.set(next.id,ui);
    const yaml=stringifyYaml(next);
    const update=text=>replaceCard(text,source,yaml,line);
    pending=true;
    try{
      const view=app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view)
        .find(v=>v.file===file&&v.getMode()==='source');
      if(view){
        const editor=view.editor,text=editor.getValue(),result=update(text);
        let start=0,end=0;
        while(start<text.length&&text[start]===result[start])start++;
        while(end<Math.min(text.length,result.length)-start&&text.at(-1-end)===result.at(-1-end))end++;
        editor.replaceRange(result.slice(start,result.length-end),editor.offsetToPos(start),editor.offsetToPos(text.length-end));
      }else await app.vault.process(file,update);
      source=yaml;
      data=next;
      if(root.isConnected)draw();
    }finally{pending=false;}
  };
  function resolve(key,name){
    const matches=index[key].filter(f=>f.basename.toLowerCase()===name.toLowerCase()||f.path===name);
    const file=matches.length===1?matches[0]:null;
    const id=file&&app.metadataCache.getFileCache(file)?.frontmatter?.['compendium-id'];
    return {file,id,info:compendium.npcReference(id,data.lineage),ambiguous:matches.length>1};
  }
  function reference(key,name,parent){
    const {file,id,info,ambiguous}=resolve(key,name);
    if(!file){
      element(parent,'div',name+(ambiguous?' \u00b7 multiple matches, enter the full path':' \u00b7 no compendium match'),'npc-muted');
      return;
    }
    const block=element(parent,'details',null,'npc-reference');
    const summary=element(block,'summary',file.basename);
    if(info?.summary&&key!=='species')element(summary,'span',' \u00b7 '+info.summary,'npc-muted');
    const link=element(block,'a','Open compendium entry','internal-link');
    link.href=file.path;
    link.onclick=e=>{e.preventDefault();e.stopPropagation();app.workspace.openLinkText(file.path,context.sourcePath,true);};
    const content=element(block,'div',null,'npc-content');
    async function fill(){
      try{
        if(info)await compendium.renderEntry(plugin,id,content,cardContext);
        else {
          const note=await app.vault.cachedRead(file);
          element(content,'div',note.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'').trim(),'npc-text');
        }
      }catch(error){element(content,'p','Unable to load entry \u2014 '+error.message);}
    }
    if(key==='species'){block.open=true;void fill();}
    else block.addEventListener('toggle',()=>{if(block.open)void fill();},{once:true});
  }
  plugin.npcViews??=new Map();
  const ui=plugin.npcViews.get(data.id)||{tab:'Actions',folds:new Map(),filter:'All',rolls:[]};
  if(data.id)plugin.npcViews.set(data.id,ui);
  let active=ui.tab;
  function fold(parent,title,expanded=false){
    const details=element(parent,'details',null,'dndcustom-mm-details');
    element(details,'summary',title);
    details.open=ui.folds.get(title)??expanded;
    details.addEventListener('toggle',()=>ui.folds.set(title,details.open));
    return details;
  }
  let releaseLayout;
  const lifecycle=new MarkdownRenderChild(root);
  lifecycle.onunload=()=>releaseLayout?.();
  context.addChild(lifecycle);
  function clear(){
    releaseLayout?.();
    releaseLayout=null;
    for(const child of children.splice(0))child.unload?.();
    root.replaceChildren();
  }
  function draw(){
    clear();
    const header=element(root,'div',null,'dndcustom-cs-header');
    const head=element(header,'div',null,'npc-line');
    element(head,'div',data.name||'???','dndcustom-cs-char-name');
    button(head,'Edit NPC',()=>{
      clear();
      edit(root,data,index,save,draw,active);
    });
    const identity=[data.species||'???',data.lineage,data.class||'???','Level '+(data.level??'?'),data.role,data.attitude].filter(Boolean);
    element(header,'div',identity.join(' \u00b7 '),'dndcustom-cs-char-sub');
    if(data.portrait){
      const path=String(data.portrait).replace(/^!?\[\[|\]\]$/g,'');
      const file=app.vault.getAbstractFileByPath(path)||app.metadataCache.getFirstLinkpathDest(path,context.sourcePath);
      if(file&&/^(png|jpg|jpeg|webp|gif|avif)$/i.test(file.extension)){
        const img=element(element(root,'div',null,'dndcustom-mm-portrait'),'img');
        img.src=app.vault.getResourcePath(file);
        img.alt=data.name||'NPC portrait';
      }else element(header,'small','Portrait unavailable: '+path,'npc-muted');
    }
    const species=data.species&&resolve('species',String(data.species)).info;
    const hp=data.hp??(data.maxHp!=null?Math.max(0,data.maxHp-(data.damage||0)):'?');
    const initiative=data.initiative??modifier(data,'dex');
    const core=element(root,'div',null,'dndcustom-cs-section');
    const stats=element(core,'div',null,'dndcustom-cs-core-row');
    const primary=element(stats,'div',null,'dndcustom-mm-meta-line dndcustom-core-stats');
    const secondary=element(stats,'div',null,'dndcustom-mm-meta-line');
    function stat(parent,label,value){
      const pill=element(parent,'div',null,'dndcustom-cs-pill');
      element(pill,'span',label,'dndcustom-cs-pill-label');
      return element(pill,'span',value,'dndcustom-cs-pill-value');
    }
    function roll(label,amount,saveTurn=false,expression){
      const {count,sides,bonus}=expression?diceParts(expression):{count:1,sides:20,bonus:amount};
      const dice=Array.from({length:count},()=>1+Math.floor(Math.random()*sides));
      const result=dice.reduce((sum,n)=>sum+n,0);
      const total=result+bonus;
      const title=(data.name||'???')+' \u00b7 '+label;
      const message=title+'  ['+dice.join(', ')+'] '+signed(bonus)+' = '+total;
      plugin.rollHistory.unshift({label:title,die:count===1?'d'+sides:count+'d'+sides,result,modifier:bonus,timestamp:new Date().toLocaleString()});
      ui.rolls.unshift(message);
      ui.rolls.length=Math.min(ui.rolls.length,30);
      refreshLog();
      new Notice(message);
      output.textContent=message;
      if(saveTurn)return save({...data,turn:total});
    }
    function roller(parent,label,value,saveTurn=false){
      if(value==null){element(parent,'span','?');return;}
      const b=button(parent,signed(value),()=>roll(label,value,saveTurn));
      b.className='dndcustom-mm-roll';
      b.title='Roll '+label+' (1d20 '+signed(value)+')';
      b.setAttribute('aria-label',b.title);
    }
    stat(primary,'AC',data.ac??'?');
    roller(stat(primary,'Initiative'), 'Initiative',initiative,true);
    stat(primary,'HP',hp+' / '+(data.maxHp??'?')+(data.tempHp?' +'+data.tempHp+' temp':''));
    stat(primary,'Speed',data.speed??species?.speed??'?');
    stat(secondary,'Prof. Bonus',signed(proficiency(data)));
    if(data.turn!=null){
      stat(secondary,'Initiative result',data.turn);
      button(secondary,'Clear initiative',()=>{
        const next={...data};delete next.turn;return save(next);
      });
    }
    const overview=element(root,'div',null,'dndcustom-character-overview');
    restControls(overview,data,hp,save);
    const passive=['Perception','Investigation','Insight'].map(name=>{
      const bonus=checkBonus(data,name,skills[name]);
      return name+' '+(bonus==null?'?':10+bonus);
    });
    element(overview,'div','Passive '+passive.join(' \u00b7 '),'dndcustom-session-line');
    if(data.senses)element(overview,'div',data.senses,'dndcustom-session-status');
    const inspire=element(overview,'label',null,'dndcustom-inspiration');
    function checkbox(parent,name,checked,update){
      const box=element(parent,'input');
      box.type='checkbox';
      box.checked=checked;
      element(parent,'span',name);
      box.onchange=async()=>{
        try{await update(box.checked);}
        catch(error){box.checked=checked;new Notice(error.message);}
      };
    }
    checkbox(inspire,'Heroic Inspiration',!!data.inspiration,value=>save({...data,inspiration:value}));
    const current=list(data.conditions);
    const effects=fold(overview,'Conditions & Exhaustion');
    if(current.length||data.exhaustion){
      const summary=[...current];
      if(data.exhaustion)summary.push('Exhaustion '+data.exhaustion);
      element(effects.firstElementChild,'span',' \u00b7 '+summary.join(', '),'npc-muted');
    }
    const conditions=new Set(['Blinded','Charmed','Deafened','Frightened','Grappled','Incapacitated','Invisible','Paralyzed','Petrified','Poisoned','Prone','Restrained','Stunned','Unconscious',...current]);
    for(const file of index.conditions)conditions.add(file.basename.replace(/ Condition$/,''));
    conditions.delete('Exhaustion');
    for(const name of conditions){
      const label=element(effects,'label',null,'dndcustom-condition-option');
      checkbox(label,name,current.includes(name),checked=>save({...data,conditions:checked?[...current,name]:current.filter(c=>c!==name)}));
    }
    const exhaustion=element(element(effects,'label','Exhaustion '),'input');
    exhaustion.type='number';exhaustion.min='0';exhaustion.max='6';exhaustion.value=data.exhaustion??0;
    exhaustion.onchange=async()=>{
      try{await save({...data,exhaustion:exhaustion.valueAsNumber});}
      catch(error){exhaustion.value=data.exhaustion??0;new Notice(error.message);}
    };
    if(data.concentration)element(overview,'div','Concentrating on '+data.concentration,'dndcustom-session-status');
    const tableWrap=element(root,'div',null,'dndcustom-mm-table-scroll');
    const table=element(tableWrap,'table',null,'dndcustom-mm-abilities');
    const cells=abilities.map(key=>{
      const row=Array.from({length:4},()=>root.ownerDocument.createElement('td'));
      row[0].textContent=key.toUpperCase();
      row[1].textContent=data[key]??'?';
      roller(row[2],key.toUpperCase()+' check',modifier(data,key));
      roller(row[3],key.toUpperCase()+' save',checkBonus(data,key,key));
      return row;
    });
    releaseLayout=plugin.configureAbilityLayout(root,table,cells);
    const output=element(root,'div',null,'npc-muted');
    output.setAttribute('aria-live','polite');
    const trained=Object.keys(skills).filter(name=>data.training?.[name]);
    const summary=element(root,'div',null,'dndcustom-mm-skill-summary');
    element(summary,'strong','Skills ');
    if(!trained.length)element(summary,'span','???');
    trained.forEach((name,i)=>{
      if(i)element(summary,'span',', ');
      element(summary,'span',name+' ');
      roller(summary,name,checkBonus(data,name,skills[name]));
    });
    const languages=element(root,'div',null,'dndcustom-mm-language-summary');
    element(languages,'strong','Languages ');
    element(languages,'span',data.languages||'???');
    const profs=fold(root,'Proficiencies');
    const saveNames=abilities.filter(key=>data.training?.[key]).map(k=>k.toUpperCase());
    element(profs,'div','Saving throws \u00b7 '+(saveNames.join(', ')||'???'));
    element(profs,'div','Skills \u00b7 '+(trained.map(n=>n+(data.training[n]===2?' (expertise)':'')).join(', ')||'???'));
    element(profs,'div',data.proficiencies||'???','npc-text');
    const tracker=fold(root,'HP & Death Saves',hp===0);
    if(data.damage||data.tempHp)element(tracker.firstElementChild,'span',data.damage?' · '+data.damage+' damage':' · '+data.tempHp+' temp','npc-muted');
    if(data.maxHp>0){
      const bar=element(tracker,'progress');
      bar.max=data.maxHp;bar.value=hp;bar.setAttribute('aria-label','Hit points');
    }
    const controls=element(tracker,'div',null,'npc-line dndcustom-session-line');
    const amount=element(controls,'input');
    amount.type='number';amount.min='1';amount.placeholder='Amount';amount.setAttribute('aria-label','HP amount');
    for(const [label,sign] of [['Damage',1],['Heal',-1]])button(controls,label,()=>{
      const next={...data};
      if(next.hp==null&&next.maxHp!=null){next.hp=hp;delete next.damage;}
      if(!(amount.valueAsNumber>0))throw Error('Enter a positive amount.');
      adjust(next,sign*amount.valueAsNumber);
      return save(next);
    });
    if(data.hp==null&&data.maxHp==null)element(controls,'span',(data.damage||0)+' damage tracked','npc-muted');
    button(controls,'Set temp HP',()=>{
      if(!Number.isSafeInteger(amount.valueAsNumber)||amount.valueAsNumber<0)throw Error('Enter temporary HP.');
      return save({...data,tempHp:amount.valueAsNumber});
    });

    if(data.hitDice)element(tracker,'span','Hit dice '+data.hitDice);
    {
      const death=element(tracker,'div',null,'npc-line');
      for(const key of ['successes','failures']){
        element(death,'span','Death save '+key);
        for(let i=1;i<=3;i++){
          const filled=i<=(data[key]||0);
          const pip=button(death,filled?'\u25cf':'\u25cb',()=>save({...data,[key]:filled?i-1:i}));
          pip.setAttribute('aria-label',key+' '+i);
        }
      }
    }
    const grid=element(fold(root,'All Skills'),'div',null,'npc-skills');
    for(const [name,ability] of Object.entries(skills)){
      const row=element(grid,'div',null,'npc-line');
      element(row,'span',name);
      element(row,'small',ability.toUpperCase(),'npc-muted');
      roller(row,name,checkBonus(data,name,ability));
    }
    const nav=element(root,'div',null,'dndcustom-character-tabs');
    nav.setAttribute('role','tablist');
    nav.setAttribute('aria-label','Character sheet sections');
    const panels=element(root,'div',null,'dndcustom-character-panels');
    const panel=element(panels,'div',null,'npc-panel dndcustom-character-panel');
    panel.setAttribute('role','tabpanel');
    panel.id='npc-panel-'+crypto.randomUUID();
    const tabs=['Actions','Spells','Inventory','Features & Traits','Background','Notes','Extras'];
    const log=fold(root,'Roll Log');
    const entries=element(log,'div');
    function refreshLog(){
      entries.replaceChildren();
      if(!ui.rolls.length)element(entries,'span','No rolls yet.','npc-muted');
      for(const message of ui.rolls)element(entries,'div',message,'dndcustom-session-status');
    }
    refreshLog();
    const heading=title=>element(panel,'div',title,'dndcustom-cs-section-hdr');
    function show(key,title){
      heading(title);
      element(panel,'div',data[key]||'???','npc-text');
    }
    function refs(key,title){
      heading(title);
      const values=list(data[key]);
      if(!values.length)element(panel,'div','???','npc-muted');
      for(const name of values)reference(key,key==='conditions'?name+' Condition':name,panel);
    }
    function displayTab(title){
      active=title;
      ui.tab=title;
      for(const b of nav.children){
        const selected=b.textContent===title;
        b.setAttribute('aria-selected',String(selected));
        b.tabIndex=selected?0:-1;
        if(selected)panel.setAttribute('aria-labelledby',b.id);
      }
      for(const child of children.splice(0))child.unload?.();
      panel.replaceChildren();
      if(title==='Actions'){
        heading('Actions');
        const filters=element(panel,'div',null,'dndcustom-filter-row');
        const filterNames=['All','Attack','Action','Bonus Action','Reaction','Other','Limited Use'];
        for(const filter of filterNames){
          const b=button(filters,filter,()=>{ui.filter=filter;displayTab('Actions');});
          b.classList.add('dndcustom-subtab');
          b.setAttribute('aria-pressed',String(ui.filter===filter));
        }
        const visible=(...names)=>ui.filter==='All'||names.includes(ui.filter);
        if(visible('Attack','Action')){
          heading('Attacks');
          if(!data.attacks?.length)element(panel,'div','???','npc-muted');
          for(const attack of data.attacks||[]){
            const card=element(panel,'div',null,'dndcustom-action-card');
            const line=element(card,'div',null,'dndcustom-session-line');
            element(line,'strong',attack.name);
            if(attack.bonus==null)element(line,'span','ATK ?');
            else button(line,'ATK '+signed(attack.bonus),()=>roll(attack.name+' attack',attack.bonus));
            if(attack.damage)button(line,'DMG '+attack.damage,()=>roll(attack.name+' damage',0,false,attack.damage));
          }
          if(species?.ancestryDamage)element(panel,'strong','Breath Weapon and resistance \u00b7 '+species.ancestryDamage);
          if(list(data.items).length)refs('items','Equipment actions');
        }
        if(visible('Action'))show('actions','Actions');
        if(visible('Bonus Action'))show('bonusActions','Bonus Actions');
        if(visible('Reaction'))show('reactions','Reactions');
        if(visible('Limited Use'))show('resources','Limited Use');
        if(visible('Other')){
          show('otherActions','Other');
          if(data.species)refs('species','Species abilities');
          if(data.creature)refs('creature','Creature profile');
          if(current.length)refs('conditions','Condition effects');
        }
      }else if(title==='Spells'){
        const line=element(panel,'div',null,'npc-line');
        element(line,'strong','Spell attack');
        roller(line,'Spell attack',data.spellAttack);
        element(line,'strong','Save DC '+(data.spellDC??'?'));
        heading('Spell slots');
        const slots=slotCounts(data.slots);
        if(!slots.length)element(panel,'span','?');
        slots.forEach((max,index)=>{
          if(!max)return;
          const row=element(panel,'div',null,'npc-line');
          const used=data.spentSlots?.[index]??0;
          element(row,'span','Level '+(index+1)+' \u00b7 '+(max-used)+' / '+max);
          for(let i=0;i<max;i++){
            const spent=i<used;
            const pip=button(row,spent?'\u25cb':'\u25cf',()=>{
              const spentSlots=slots.map((_,level)=>data.spentSlots?.[level]??0);
              spentSlots[index]+=spent?-1:1;
              return save({...data,spentSlots});
            });
            pip.title=(spent?'Restore':'Spend')+' level '+(index+1)+' slot';
            pip.setAttribute('aria-label',pip.title);
          }
        });
        show('concentration','Concentration');
        refs('spells','Spells');
      }else if(title==='Features & Traits'){
        refs('species','Inherited traits');
        refs('creature','Creature profile');
        for(const [key,label] of sections[title])key==='feats'?refs(key,label):show(key,label);
      }else{
        for(const [key,label] of sections[title])key==='items'?refs(key,label):show(key,label);
      }
    }
    for(const title of tabs){
      const b=button(nav,title,()=>displayTab(title));
      b.className='dndcustom-character-tab';
      b.id=panel.id+'-'+tabs.indexOf(title);
      b.setAttribute('role','tab');
      b.setAttribute('aria-controls',panel.id);
      b.onkeydown=e=>{
        const i=tabs.indexOf(title);
        const next={ArrowRight:(i+1)%tabs.length,ArrowLeft:(i+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[e.key];
        if(next==null)return;
        e.preventDefault();
        displayTab(tabs[next]);
        nav.children[next].focus();
      };
    }
    displayTab(active);
  }
  draw();
}
function register(plugin,compendium){
  plugin.registerMarkdownCodeBlockProcessor('dnd-npc',(source,el,context)=>render(plugin,compendium,source,el,context));
  plugin.addCommand({
    id:'insert-npc-card',name:'Insert NPC card',
    editorCallback:editor=>{
      const name=editor.getSelection().trim()||'???';
      const block='\x60\x60\x60dnd-npc\n'+stringifyYaml({id:crypto.randomUUID(),name}).trimEnd()+'\n\x60\x60\x60';
      editor.replaceSelection('\n'+block+'\n');
    }
  });
}
module.exports={register,adjust,replaceCard,validate,checkBonus,proficiency,diceParts,slotCounts};
