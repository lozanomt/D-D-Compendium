'use strict';
const assert=require('node:assert/strict'),R=require('./lib/character-rules.js'),fixture=require('./tests/legacy-monk-cleric.json');
const raw=JSON.parse(JSON.stringify(fixture)),char=R.effectiveCharacter(raw),stats=R.stats(char),m=R.metrics(char,stats);
assert.equal(stats.dex,17,'Selected lineage bonus applies even with isGranted=false');assert.equal(m.ac,15);assert.equal(m.speed,40);assert.equal(m.saves.wis,2);assert.equal(m.saves.cha,-1);assert.equal(m.saves.str,1);assert.equal(m.saves.dex,5);
assert.equal(m.unarmedAttack,5);assert.equal(m.martialDie,'1d4');assert.equal(m.unarmedBonus,3);
assert.equal(m.initiative,3);
const tortle={race:{baseRaceName:'Tortle',racialTraits:[{definition:{name:'Natural Armor'}}]},
  inventory:[],modifiers:{race:[{type:'set',subType:'unarmored-armor-class',value:7}]}};
assert.equal(R.metrics(tortle,{...stats,dex:15}).ac,17);
tortle.inventory.push({equipped:true,definition:{armorTypeId:3,armorClass:18}});
assert.equal(R.metrics(tortle,{...stats,dex:8}).ac,17);
tortle.inventory.push({equipped:true,definition:{armorTypeId:4,armorClass:2}});
assert.equal(R.metrics(tortle,stats).ac,19);
const staff={id:71,equipped:false,quantity:1,definition:{name:'Quarterstaff',type:'Quarterstaff',filterType:'Weapon',categoryId:1,isMonkWeapon:true,damage:{diceString:'1d6'},properties:[{name:'Versatile',notes:'1d8'}]}};
const trained={...char,inventory:[staff],modifiers:{class:[{type:'proficiency',subType:'simple-weapons'}]}};
const staffRoll=R.weaponAction(staff,trained,stats,R.metrics(trained,stats));
assert.deepEqual([staffRoll.attack,staffRoll.dice,staffRoll.bonus,staffRoll.versatile],[5,'1d6',3,'1d8']);
assert(!R.actionList(trained).some(a=>a.id==='weapon-71'));
const bow={id:72,equipped:true,definition:{name:'Longbow',type:'Longbow',filterType:'Weapon',categoryId:2,attackType:2,damage:{diceString:'1d8'}}};
const archer={...trained,inventory:[bow],modifiers:{feat:[{type:'bonus',subType:'ranged-weapon-attacks',value:2}]}};
assert.equal(R.actionList(archer,stats).find(a=>a.id==='weapon-72').attack,5);
archer.modifiers.feat.push({type:'proficiency',subType:'martial-weapons'});
assert.equal(R.actionList(archer,stats).find(a=>a.id==='weapon-72').attack,7);
const initiativeChar={...char,modifiers:{feat:[
  {type:'bonus',subType:'initiative',value:5},
  {type:'proficiency',subType:'initiative'},
  {type:'half-proficiency',subType:'ability-checks'},
  {type:'bonus',subType:'initiative',value:4,restriction:'Only outdoors'}
]}};
assert.equal(R.metrics(initiativeChar,{...stats,dex:8}).initiative,6);
assert(R.activeFeatures(char).some(f=>f.definition.name==='Hand of Healing'));assert(!R.activeFeatures(char).some(f=>f.definition.name==='Hand of Ultimate Mercy'));assert(!R.activeFeatures(char).some(f=>f.definition.name==='Channel Divinity'));
assert.equal(char.feats.length,1);assert.equal(char.classSpells[0].spells.filter(s=>s.definition.name==='Bless').length,1);assert(char.classSpells[0].spells.find(s=>s.definition.name==='Cure Wounds').alwaysPrepared);
assert.equal(raw.classSpells.length,0,'Deriving a view does not mutate the source spell array');
const armoredRaw=JSON.parse(JSON.stringify(raw));armoredRaw.inventory=[{id:50,equipped:false,quantity:1,definition:{name:'Leather',canEquip:true,armorTypeId:1,armorClass:11}}];
let armored=R.effectiveCharacter(armoredRaw,{'50':true});assert.equal(R.metrics(armored).ac,14);assert.equal(R.metrics(armored).speed,30);assert.equal(R.metrics(armored).canMartial,false);
assert.equal(R.metrics(R.effectiveCharacter(armoredRaw,{'50':false})).ac,15);
const unarmed=R.actionList(char).find(a=>a.id==='basic-unarmed');assert.equal(unarmed.attack,5);assert.equal(unarmed.dice,'1d4');assert.equal(unarmed.bonus,3);
const saveSpell={source:'class',sourceId:raw.classes[1].id,spell:{definition:{name:'Word of Radiance',level:0,requiresSavingThrow:true,saveDcAbilityId:3,requiresAttackRoll:false}}};const info=R.spellInfo(char,saveSpell);assert.equal(info.dc,12);assert.equal(info.save,'CON');assert.equal(info.requiresAttack,false);
const healing={source:'class',sourceId:raw.classes[1].id,spell:{definition:{name:'Cure Wounds',level:1,description:'A creature regains 1d8 hit points. At higher levels, healing increases by 1d8 per slot level.'}}};assert.equal(R.spellInfo(char,healing).bonus,5);assert.equal(R.spellInfo(char,healing,stats,2).dice,'2d8');assert.equal(R.spellInfo(char,healing,stats,2).bonus,6);
assert.equal(R.legacy(char),true);console.log('PASS: live-matching AC/speed/saves/Martial Arts; armor transitions; class levels; domain-spell merging; save DCs; healing/upcasting; source immutability; placeholder filtering.');

assert.equal(R.halfHitDiceRecovery(char),true);assert.equal(R.halfHitDiceRecovery({...char,preferences:{longRestType:2}}),false);assert.equal(R.halfHitDiceRecovery({...char,preferences:{longRestType:1}}),true);console.log('PASS: explicit DDB rest preference takes precedence over class edition.');

{
  const blade={id:95,equipped:true,definition:{name:'Test blade',filterType:'Weapon',categoryId:1,
    properties:[{name:'Finesse'}],damage:{diceString:'1d6'},grantedModifiers:[{type:'bonus',subType:'magic',value:1}]}};
  const hero={...trained,inventory:[blade],classes:[{level:5,definition:{}}],actions:{race:[
    {id:96,name:'Test attack',displayAsAttack:true,isProficient:true,abilityModifierStatId:4,dice:{diceString:'2d6 + 1',fixedValue:1}},
    {id:97,name:'Fixed',displayAsAttack:true,fixedToHit:6,abilityModifierStatId:1,dice:{diceString:'1d8'}}
  ]}};
  const scores={...stats,str:8,dex:18,int:14};
  const rows=R.actionList(hero,scores);
  const weapon=rows.find(a=>a.id==='weapon-95');
  assert.deepEqual(weapon.attackTerms.map(t=>t.value),[4,3,1]);
  assert.match(weapon.attackTerms[0].label,/Dexterity.*Finesse/);
  assert.deepEqual([weapon.attack,weapon.bonus],[8,5]);
  assert.equal(R.actionList(hero,{...scores,str:20}).find(a=>a.id==='weapon-95').bonus,6);
  const other=rows.find(a=>a.id==='race:96');
  assert.deepEqual([other.attack,other.dice,other.bonus],[5,'2d6',3]);
  assert.match(other.attackTerms[0].label,/Intelligence/);
  const fixed=rows.find(a=>a.id==='race:97');
  assert.deepEqual([fixed.attack,fixed.bonus],[6,-1]);
  for(const a of [...rows,staffRoll,...R.actionList(archer,stats)]){
    if(a.attack!=null)assert.equal(a.attackTerms.reduce((n,t)=>n+t.value,0),a.attack);
    if(a.kind==='damage')assert.equal(a.damageTerms.reduce((n,t)=>n+t.value,0),a.bonus);
  }
}

{
  const test={...char,actions:{class:[{id:999,name:'Test combo',snippet:'Spend 1 Ki point to make two unarmed strikes.',isMartialArts:true,displayAsAttack:true}]}};
  const combo=R.actionList(test).find(a=>a.id==='class:999');
  assert.deepEqual([combo.resourceKey,combo.cost,combo.strikes],['monk',1,2]);
}

assert.equal(R.actionCount({snippet:'Make three melee weapon attacks.'}),3);
assert.equal(R.actionCount({description:'You can attack twice instead of once.'}),2);
assert.equal(R.actionCount({description:'Attack two targets.'}),1);
assert.equal(R.actionCount({attackCount:4}),4);
assert.equal(R.actionsTaken({remaining:2,awaitingDamage:true},2),1);
assert.equal(R.actionCount({snippet:'Take the Dodge action.'},{definition:{snippet:'Make two unarmed strikes.'}}),1);
