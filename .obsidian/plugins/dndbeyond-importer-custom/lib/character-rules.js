'use strict';
const ABILITIES=['str','dex','con','int','wis','cha'];
const ABILITY_NAMES=['Strength','Dexterity','Constitution','Intelligence','Wisdom','Charisma'];
const mod=n=>Math.floor((Number(n)-10)/2);
const signed=n=>Number(n)>=0?'+'+n:String(n);
const text=html=>String(html||'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/(p|li|tr|h[1-6])>/gi,'\n').replace(/<\/(?:td|th)>/gi,'  ').replace(/<li[^>]*>/gi,'• ').replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/\[\/?(?:action|condition|spell|skill|sense|rule|item|weapon|monster)\]/gi,'').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/[ \t]+\n/g,'\n').replace(/\n[ \t]+/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
const slug=s=>String(s||'unknown').toLowerCase().replace(/\s+/g,'-');
function legacy(char) {
  const classes=char.classes||[];
  return classes.length>0 && classes.every(c=>(c.definition?.sources||[]).some(s=>[1,2].includes(s.sourceId)) || c.definition?.isLegacy===true);
}
function halfHitDiceRecovery(char) {
  if(char.preferences?.longRestType===1)return true;
  if(char.preferences?.longRestType===2)return false;
  return legacy(char);
}
function activeFeatures(char) {
  return (char.classes||[]).flatMap(c=>(c.classFeatures||[]).filter(f=>f.definition && !f.definition.hideInSheet && (f.definition.requiredLevel||0)<=c.level).map(f=>({...f,classId:c.id,className:c.definition?.name,subclass:c.subclassDefinition?.name,level:c.level})));
}
function effectiveCharacter(raw,equipment={},state={}) {
  const char={...raw};const features=activeFeatures(raw),active=new Set(features.map(f=>f.definition.id));
  const future=new Set((raw.classes||[]).flatMap(c=>(c.classFeatures||[]).filter(f=>(f.definition?.requiredLevel||0)>c.level).map(f=>f.definition.id)));
  const secondaryProf=new Set((raw.classes||[]).filter(c=>c.isStartingClass===false).flatMap(c=>(c.classFeatures||[]).filter(f=>f.definition?.name==='Proficiencies').map(f=>f.definition.id)));
  char.inventory=(raw.inventory||[]).filter(Boolean).map(item=>({...item,equipped:equipment[item.id]??equipment[slug(item.definition?.name)]??item.equipped,isAttuned:state.attuned?.[item.id]??item.isAttuned,quantity:state.quantities?.[item.id]??item.quantity}));
  const activeItems=new Set(char.inventory.filter(i=>i.equipped&&(!i.definition?.canAttune||i.isAttuned)).map(i=>i.id));
  char.modifiers=Object.fromEntries(Object.entries(raw.modifiers||{}).map(([source,list])=>[source,(list||[]).filter(m=>{
    if(!m)return false;
    if(source==='class' && future.has(m.componentId)&&!active.has(m.componentId))return false;
    if(source==='class' && secondaryProf.has(m.componentId)&&m.availableToMulticlass===false)return false;
    if(source==='item' && m.componentTypeId===1439493548 && !activeItems.has(m.componentId))return false;
    return true;
  })]));
  char.feats=(raw.feats||[]).filter(f=>f?.definition && !(f.definition.categories||[]).some(t=>t.tagName==='__DISGUISE_FEAT'));
  char.classSpells=(raw.classSpells||[]).map(group=>({...group,spells:(group.spells||[]).filter(s=>s?.definition).map(s=>({...s}))}));
  for(const supplement of raw._customSupplement?.classes||[]) {
    const c=(raw.classes||[]).find(c=>c.id===supplement.characterClassId);if(!c||c.level!==supplement.level)continue;
    let group=char.classSpells.find(g=>g.characterClassId===c.id);if(!group){group={characterClassId:c.id,spells:[]};char.classSpells.push(group);}
    const present=new Map(group.spells.map(s=>[s.definition.id,s]));
    for(const s of [...(supplement.prepared||[]),...(supplement.known||[])]) {
      if(!s?.definition)continue;const existing=present.get(s.definition.id);
      if(existing){if(s.alwaysPrepared)existing.alwaysPrepared=true;continue;}
      const incoming={...s,prepared:false};group.spells.push(incoming);present.set(s.definition.id,incoming);
    }
  }
  char.spells=Object.fromEntries(Object.entries(raw.spells||{}).map(([k,v])=>[k,(v||[]).filter(s=>s?.definition)]));
  char.actions=Object.fromEntries(Object.entries(raw.actions||{}).map(([source,list])=>[source,(list||[]).filter(a=>{
    if(!a)return false;
    if(source==='class'&&a.componentId&&a.componentTypeId===12168134&&!active.has(a.componentId))return false;
    return true;
  })]));
  char.classFeatures=features;
  return char;
}
function modifiers(char){return Object.values(char.modifiers||{}).flat().filter(Boolean);}
function stats(char) {
  const all=modifiers(char);return Object.fromEntries(ABILITIES.map((key,i)=>{
    const override=char.overrideStats?.find(s=>s.id===i+1)?.value;
    const base=char.stats?.find(s=>s.id===i+1)?.value??10;
    const bonus=(char.bonusStats||[]).filter(s=>s.id===i+1).reduce((n,s)=>n+Number(s.value||0),0)+all.filter(m=>m.type==='bonus'&&m.subType===ABILITY_NAMES[i].toLowerCase()+'-score').reduce((n,m)=>n+Number(m.value||0),0);
    return [key,override??base+bonus];
  }));
}
function abilityTerm(scores,key) {
  return {label:ABILITY_NAMES[ABILITIES.indexOf(key)]+' ('+scores[key]+')',value:mod(scores[key])};
}

function totalModifiers(terms) {
  return terms.reduce((total,term)=>total+term.value,0);
}

function unarmedRoll(scores,canMartial,pb,requestedAbility) {
  const useDex=canMartial && (requestedAbility==='dex' ||
    (requestedAbility!=='str' && mod(scores.dex)>mod(scores.str)));
  const ability=abilityTerm(scores,useDex?'dex':'str');
  if(useDex) ability.label+=' via Martial Arts';
  const attackTerms=[ability,{label:'Proficiency',value:pb}];
  const damageTerms=canMartial?[ability]:[{label:'Base unarmed damage',value:1},ability];
  return {attackTerms,damageTerms,attack:totalModifiers(attackTerms),bonus:totalModifiers(damageTerms)};
}

// DDB can supply the modifier only in a feature's scale expression.
function scaledAction(action,feature,scores,metrics) {
  const definition=feature?.definition;
  const template=[action.snippet,definition?.snippet,action.description,definition?.description].filter(Boolean).join('\n');
  const match=template.match(/\{\{scalevalue\}\}\s*(?:\+\s*)?\{\{modifier:(str|dex|con|int|wis|cha)(?:#(?:signed|unsigned))?\}\}/i);
  const written=template.match(/Martial Arts die\s*(?:\+|plus)\s*(?:your\s+)?(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) modifier/i);
  if(!match && !written) return null;
  const key=ABILITIES[action.abilityModifierStatId-1] || (match||written)[1].slice(0,3).toLowerCase();
  const damageTerms=[abilityTerm(scores,key)];
  const martial=/martial arts die/i.test(template);
  const dice=feature?.levelScale?.dice?.diceString || action.dice?.diceString || (martial?metrics.martialDie:null);
  if(!dice) return null;
  return {dice,damageTerms,bonus:totalModifiers(damageTerms),
    dieSource:martial?'Martial Arts':definition?.name||action.name,
    kind:/\b(?:restore|regain|heal)\w*\b[^.]{0,150}\bhit points\b/i.test(template)?'healing':'damage'};
}

function metrics(char,scores=stats(char)) {
  const all=modifiers(char),dex=mod(scores.dex),wis=mod(scores.wis);
  const armor=char.inventory.filter(i=>i.equipped&&i.definition?.armorClass&&i.definition.armorTypeId!==4),shields=char.inventory.filter(i=>i.equipped&&i.definition?.armorTypeId===4);
  // Tortle Natural Armor is a fixed base. Its DDB modifier encodes 7 above 10.
  const tortleShell=[char.race?.baseRaceName,char.race?.fullName].includes('Tortle')
    && char.race?.racialTraits?.some(t=>t?.definition?.name==='Natural Armor');
  let ac=tortleShell?17:10+dex;
  if(armor.length&&!tortleShell)ac=Math.max(...armor.map(i=>{const d=i.definition;return d.armorClass+(d.armorTypeId===3?0:d.armorTypeId===2?Math.min(2,dex):dex);}));
  if(!armor.length)for(const m of all){
    if(m.subType==='unarmored-armor-class'&&m.type==='set'&&m.statId && (!shields.length || !(char.classes||[]).some(c=>c.definition?.name==='Monk')))ac=Math.max(ac,10+dex+mod(scores[ABILITIES[m.statId-1]]));
    if(m.subType==='unarmored-defense-wisdom'&&!shields.length)ac=Math.max(ac,10+dex+wis);
    if(m.subType==='unarmored-defense-constitution')ac=Math.max(ac,10+dex+mod(scores.con));
    if(m.type==='set'&&m.subType==='unarmored-armor-class'&&m.value>0)ac=Math.max(ac,m.value+dex);
  }
  ac+=shields.length?Math.max(...shields.map(i=>i.definition.armorClass||0)):0;
  ac+=all.filter(m=>m.type==='bonus'&&m.subType==='armor-class').reduce((n,m)=>n+Number(m.value||0),0);
  let speed=char.race?.weightSpeeds?.normal?.walk??30;
  speed+=all.filter(m=>m.type==='bonus'&&(m.subType==='speed'||m.subType==='speed-walking'||m.subType==='walking-speed'||(!armor.length&&!shields.length&&m.subType==='unarmored-movement'))).reduce((n,m)=>n+Number(m.value||0),0);
  const level=(char.classes||[]).reduce((n,c)=>n+c.level,0),pb=Math.ceil(level/4)+1;
  const initiativeMods=all.filter(m=>!m.restriction?.trim() && ['initiative','ability-checks','dexterity-ability-checks'].includes(m.subType));
  let initiative=dex;
  for(const m of initiativeMods.filter(m=>m.type==='bonus')) {
    initiative+=Number(m.value||0);
    if(ABILITIES[m.statId-1])initiative+=mod(scores[ABILITIES[m.statId-1]]);
  }
  if(initiativeMods.some(m=>m.type==='proficiency'))initiative+=pb;
  else if(initiativeMods.some(m=>m.type==='half-proficiency'))initiative+=Math.floor(pb/2);
  const saves=Object.fromEntries(ABILITIES.map((key,i)=>{const sub=ABILITY_NAMES[i].toLowerCase()+'-saving-throws';return[key,mod(scores[key])+(all.some(m=>m.type==='proficiency'&&m.subType===sub)?pb:0)+all.filter(m=>m.type==='bonus'&&[sub,'saving-throws'].includes(m.subType)).reduce((n,m)=>n+Number(m.value||0),0)];}));
  const martial=activeFeatures(char).find(f=>f.definition.name==='Martial Arts');
  const canMartial=!!martial&&!armor.length&&!shields.length&&char.inventory.filter(i=>i.equipped&&isWeapon(i.definition)).every(i=>i.definition.isMonkWeapon===true);
  const martialDie=martial?.levelScale?.dice?.diceString || (martial?(legacy(char)?'1d4':'1d6'):null);
  const unarmed=unarmedRoll(scores,canMartial,pb);
  return {ac,speed,initiative,pb,level,saves,canMartial,martialDie,unarmed,
    unarmedAttack:unarmed.attack,unarmedBonus:unarmed.attackTerms[0].value};
}
function spellInfo(char,item,scores=stats(char),castLevel) {
  const s=item.spell,d=s.definition||{},c=(char.classes||[]).find(c=>c.id===item.sourceId);
  const ability=s.spellCastingAbilityId||c?.definition?.spellCastingAbilityId||c?.subclassDefinition?.spellCastingAbilityId||5;
  const pb=Math.ceil((char.classes||[]).reduce((n,c)=>n+c.level,0)/4)+1,abilityMod=mod(scores[ABILITIES[ability-1]]??10),level=castLevel??d.level??0;
  const attack=abilityMod+pb,dc=s.overrideSaveDc||8+pb+abilityMod;
  let dice=null,bonus=0,kind='effect';
  const damage=(d.modifiers||[]).find(m=>m.type==='damage');
  if(damage?.die?.diceString){dice=damage.die.diceString;kind='damage';
    if(d.scaleType==='characterlevel'){const total=(char.classes||[]).reduce((n,c)=>n+c.level,0);const higher=(damage.atHigherLevels?.higherLevelDefinitions||[]).filter(h=>h.level<=total&&h.dice).sort((a,b)=>b.level-a.level)[0];if(higher?.dice?.diceString)dice=higher.dice.diceString;}
    else if(level>(d.level||0)){const up=(damage.atHigherLevels?.higherLevelDefinitions||[]).find(h=>h.dice?.diceString);if(up&&/^(\d+)d(\d+)$/.test(dice)){const match=dice.match(/^(\d+)d(\d+)$/),increase=Number(up.dice.diceCount||1)*(level-d.level);dice=(Number(match[1])+increase)+'d'+match[2];}}
  }
  const heal=(d.healingDice||[])[0];
  if(heal){dice=heal.diceString||heal.dice?.diceString;bonus=abilityMod;kind='healing';}
  if(!dice && /\b(restores?|regains?)\b/i.test(text(d.description)) && /\b\d+d\d+/.test(text(d.description))){dice=text(d.description).match(/\b\d+d\d+/)[0];bonus=abilityMod;kind='healing';}
  if(kind==='healing' && dice && level>(d.level||0) && /additional.*(?:1d|die)|increases? by.*1d/i.test(text(d.description))){const match=dice.match(/^(\d+)d(\d+)$/),increase=text(d.description).match(/healing increases by (\d+)d(\d+)/i);if(match)dice=(Number(match[1])+(level-d.level)*Number(increase?.[1]||1))+'d'+match[2];}
  if(kind==='healing'&&level>0&&activeFeatures(char).some(f=>f.definition.name==='Disciple of Life'))bonus+=2+level;
  return {ability,abilityMod,attack,dc,save:d.saveDcAbilityId?ABILITIES[d.saveDcAbilityId-1]?.toUpperCase():null,requiresAttack:!!d.requiresAttackRoll,requiresSave:!!d.requiresSavingThrow,dice,bonus,kind};
}
function isWeapon(d) {
  return d?.filterType==='Weapon'||(!d?.filterType && [1,2].includes(d?.categoryId) && !!(d.damage||d.attackType||d.isMonkWeapon));
}
function weaponAction(item,char,scores,m) {
  const d=item.definition;
  if(!isWeapon(d)||(item.quantity??1)<=0)return null;
  const properties=d.properties||[],ranged=d.attackType===2;
  const monk=m.canMartial&&d.isMonkWeapon;
  const finesse=properties.some(p=>p.name==='Finesse');
  const standard=ranged?'dex':'str',alternate=ranged?'str':'dex';
  const key=(monk||finesse)&&mod(scores[alternate])>mod(scores[standard])?alternate:standard;
  const ability=abilityTerm(scores,key);
  if(key!==standard) ability.label+=finesse?' via Finesse':' via Martial Arts';
  const training=[d.type,d.name].filter(Boolean).map(name=>slug(name.replace(/[,']/g,'')));
  if(d.categoryId===1)training.push('simple-weapons');
  if(d.categoryId===2)training.push('martial-weapons');
  const all=modifiers(char),proficient=all.some(b=>b.type==='proficiency'&&training.includes(b.subType));
  const attackTypes=['weapon-attacks',ranged?'ranged-weapon-attacks':'melee-weapon-attacks'];
  const attackTerms=[ability],damageTerms=[ability];
  if(proficient) attackTerms.push({label:'Proficiency',value:m.pb});
  const damageTypes=['weapon-damage',ranged?'ranged-weapon-damage':'melee-weapon-damage'];
  for(const b of all){
    if(b.type!=='bonus'||b.restriction)continue;
    const terms=attackTypes.includes(b.subType)?attackTerms:damageTypes.includes(b.subType)?damageTerms:null;
    if(!terms)continue;
    const source=b.componentId && [...(char.feats||[]),...(char.classFeatures||[]),...char.inventory]
      .find(f=>f.definition?.id===b.componentId)?.definition?.name;
    const label=source||b.friendlySubtypeName||b.subType.replace(/-/g,' ');
    if(Number(b.value))terms.push({label,value:Number(b.value)});
    if(ABILITIES[b.statId-1]){
      const stat=abilityTerm(scores,ABILITIES[b.statId-1]);
      terms.push({...stat,label:label+' via '+stat.label});
    }
  }
  for(const b of d.grantedModifiers||[]){
    if(b.type!=='bonus'||b.subType!=='magic'||(b.requiresAttunement&&!item.isAttuned)||!Number(b.value))continue;
    const magic={label:d.name+' magic bonus',value:Number(b.value)};
    attackTerms.push(magic);
    damageTerms.push(magic);
  }
  let dice=d.damage?.diceString;
  if(monk && /^1d\d+$/.test(m.martialDie) && (!dice||(/^1d\d+$/.test(dice)&&Number(m.martialDie.slice(2))>Number(dice.slice(2)))))dice=m.martialDie;
  const versatile=properties.find(p=>p.name==='Versatile')?.notes;
  if(!dice&&Number(d.fixedDamage))damageTerms.unshift({label:d.name+' base damage',value:Number(d.fixedDamage)});
  return {id:'weapon-'+item.id,name:d.name,group:'Action',attackTerms,damageTerms,
    attack:totalModifiers(attackTerms),bonus:totalModifiers(damageTerms),
    dieSource:dice!==d.damage?.diceString?'Martial Arts':d.name,dice,versatile:/^\d+d\d+$/.test(versatile)?versatile:null,
    range:(d.range||5)+(d.longRange>d.range?'/'+d.longRange:'')+' ft.',description:text(d.description),richDescription:d.description,kind:'damage'};
}
function actionsTaken(active,total){
  if(!active)return 0;
  // Older cards deducted a strike on damage or miss, after the attack roll.
  const count=active.taken??(total-(active.remaining??total)+Number(!!active.awaitingDamage));
  return Math.max(0,Math.min(total,count));
}
function actionCount(action,feature){
  const explicit=Number(action.numberOfAttacks??action.attackCount);
  if(Number.isInteger(explicit)&&explicit>1)return explicit;
  const counts={two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,twice:2,thrice:3};
  for(const raw of [action.snippet,action.description]){
    const line=text(raw).replace(/&nbsp;|\u00a0/g,' ').replace(/\{\{scalevalue\}\}/gi,feature?.levelScale?.fixedValue??'').toLowerCase();
    const match=line.match(/\b(?:makes?|making|perform|take|takes|use)\s+(?:up to\s+)?(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?:(?:unarmed|melee|ranged|weapon|spell|attack|separate|additional)\s+){0,3}(?:attacks|strikes|actions|attack rolls)\b/)||
      line.match(/\b(?:attack|strike|use this action)\s+(twice\b|thrice\b|(?:\d+|two|three|four|five|six|seven|eight|nine|ten)(?=\s+times\b))/);
    const count=counts[match?.[1]]||Number(match?.[1]);
    if(count>1)return count;
  }
  return 1;
}
function actionList(char,scores=stats(char)) {
  const m=metrics(char,scores),out=[];
  out.push({id:'basic-unarmed',name:'Unarmed Strike',group:'Action',...m.unarmed,
    dice:m.canMartial?m.martialDie:null,dieSource:m.canMartial?'Martial Arts':null,
    range:'5 ft.',description:'Make one unarmed strike.',kind:'damage'});
  for(const item of char.inventory.filter(i=>i.equipped)){
    const weapon=weaponAction(item,char,scores,m);
    if(weapon)out.push(weapon);
  }
  const labels={1:'Action',3:'Bonus Action',4:'Reaction',8:'Other'};
  for(const [source,list]of Object.entries(char.actions||{}))for(const a of list){
    const ownFeature=activeFeatures(char).find(f=>f.definition.id===a.componentId),baseDice=a.dice?.diceString||ownFeature?.levelScale?.dice?.diceString;
    const key=ABILITIES[a.abilityModifierStatId-1];
    let damageTerms=key?[abilityTerm(scores,key)]:[],attackTerms,dieSource;
    let dice=baseDice,bonus=totalModifiers(damageTerms),attack=null,kind='effect';
    const additionalDamage=/when you hit|extra .*damage/i.test(text(a.description||a.snippet));
    const scaled=scaledAction(a,ownFeature,scores,m);
    if(scaled){
      ({dice,bonus,damageTerms,dieSource,kind}=scaled);
    } else if(a.isMartialArts&&m.canMartial){
      const strike=unarmedRoll(scores,true,m.pb,ABILITIES[a.abilityModifierStatId-1]);
      dice=m.martialDie;
      dieSource='Martial Arts';
      ({bonus,damageTerms,attackTerms}=strike);
      if(a.displayAsAttack) attack=strike.attack;
      kind='damage';
    }
    else if(a.displayAsAttack)kind='damage';
    if(attack==null && a.displayAsAttack && !additionalDamage && kind==='damage'){
      attackTerms=[...damageTerms];
      if(a.isProficient)attackTerms.push({label:'Proficiency',value:m.pb});
      if(a.fixedToHit!=null)attackTerms=[{label:'Fixed attack bonus',value:Number(a.fixedToHit)}];
      attack=totalModifiers(attackTerms);
    }
    // DDB may include a flat damage adjustment in both the dice string and fixedValue.
    if(kind==='damage' && dice){
      const parsed=dice.match(/^(\d+d\d+)\s*(?:([+-])\s*(\d+))?$/i);
      if(parsed){
        dice=parsed[1];
        const flat=parsed[2]?Number(parsed[2]+parsed[3]):Number(a.dice?.fixedValue||0);
        if(flat)damageTerms.push({label:a.name+' fixed damage modifier',value:flat});
        bonus=totalModifiers(damageTerms);
      }
    }
    if(a.name==='Deflect Missiles'){
      dice='1d10';
      const level=ownFeature?.level??char.classes.find(c=>c.definition.name==='Monk')?.level??0;
      damageTerms=[abilityTerm(scores,'dex'),{label:'Monk level',value:level}];
      bonus=totalModifiers(damageTerms);
      dieSource=null;
      kind='reduction';
      attack=null;
    }
    const summary=text(a.snippet||a.description);
    const quantity=n=>Number(n)||({one:1,two:2,three:3,four:4,five:5})[n?.toLowerCase()]||0;
    const spend=summary.match(/\b(?:spend|expend|costs?)\s+(\d+|one|two|three|four|five)\s+(ki|focus)\s+points?\b/i);
    const cost=kind==='reduction'?0:quantity(spend?.[1]);
    const strikes=actionCount(a,ownFeature);
    const pool=/^(?:ki|focus) points?$/i.test(a.name);
    const resourceKey=cost||pool?'monk':a.limitedUse?.maxUses>0?'action:'+source+':'+a.id:null;
    const heal=summary.match(/regain\s+(\d+d\d+)\s*\+\s*\{\{classlevel\}\}\s*(?:HP|hit points)/i);
    if(heal&&ownFeature&&!dice){
      dice=heal[1];kind='healing';attack=null;
      damageTerms=[{label:ownFeature.className+' level',value:ownFeature.level}];
      bonus=totalModifiers(damageTerms);
    }
    out.push({id:source+':'+a.id,name:a.name,group:labels[a.activation?.activationType]||'Other',attack,dice,bonus,attackTerms,damageTerms,dieSource,range:a.range?.range?String(a.range.range)+' ft.':a.attackTypeRange===1?'5 ft.':'',description:resolvedDescription(a.description||a.snippet,char,scores,ownFeature),kind,cost,resourceKey,pool,strikes,limitedUse:a.limitedUse,source:a});
  }
  return out;
}
function resolvedRichDescription(value,char,scores,feature) {
  const scale=feature?.levelScale?.dice?.diceString||metrics(char,scores).martialDie||'';
  return String(value||'').replace(/\{\{modifier:(str|dex|con|int|wis|cha)(?:#signed)?\}\}/g,(_,a)=>signed(mod(scores[a]))).replace(/\{\{scalevalue\}\}/g,scale).replace(/\{\{classlevel\}\}/g,String(feature?.level||''));
}
function resolvedDescription(value,char,scores,feature) {return text(resolvedRichDescription(value,char,scores,feature));}

module.exports={ABILITIES,ABILITY_NAMES,mod,signed,text,slug,legacy,halfHitDiceRecovery,activeFeatures,effectiveCharacter,stats,metrics,spellInfo,weaponAction,actionList,actionsTaken,actionCount,resolvedDescription,resolvedRichDescription};
