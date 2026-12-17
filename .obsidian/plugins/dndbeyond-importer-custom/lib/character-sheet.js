'use strict';
function rollPreviews(root) {
  const doc=root.ownerDocument;
  const win=doc.defaultView;
  let popup,active;
  function hide(){
    popup?.remove();
    popup=active=null;
    doc.removeEventListener('scroll',hide,true);
    win.removeEventListener('blur',hide);
    win.removeEventListener('resize',hide);
  }
  function move(x,y){
    const {width,height}=popup.getBoundingClientRect();
    popup.style.left=Math.max(6,Math.min(x+14,win.innerWidth-width-6))+'px';
    popup.style.top=Math.max(6,y+height+20>win.innerHeight?y-height-12:y+14)+'px';
  }
  function bind(button,describe){
    const title=button.title;
    if(title && !button.hasAttribute('aria-label')) button.setAttribute('aria-label',title);
    button.removeAttribute('title');
    function refresh(){
      const {label,dice,bonus,parts=[]}=describe();
      const sign=bonus<0?' \u2212 ':' + ';
      const formula=dice?dice+sign+Math.abs(bonus):String(bonus);
      const lines=[label,formula,...parts];
      button.setAttribute('aria-description',lines.join(', '));
      if(active!==button) return;
      popup.replaceChildren();
      for(const [index,line] of lines.entries()){
        const item=doc.createElement(index===1?'strong':'div');
        item.textContent=line;
        popup.appendChild(item);
      }
    }
    function show(event){
      hide();
      active=button;
      popup=doc.createElement('div');
      popup.className='dndcustom-roll-preview';
      popup.setAttribute('aria-hidden','true');
      doc.body.appendChild(popup);
      refresh();
      const rect=button.getBoundingClientRect();
      move(event.clientX??rect.left,event.clientY??rect.bottom);
      doc.addEventListener('scroll',hide,true);
      win.addEventListener('blur',hide);
      win.addEventListener('resize',hide);
    }
    button.addEventListener('pointerenter',e=>{if(e.pointerType!=='touch') show(e);});
    button.addEventListener('pointermove',e=>{if(active===button) move(e.clientX,e.clientY);});
    button.addEventListener('focus',e=>{if(button.matches(':focus-visible')) show(e);});
    for(const event of ['pointerleave','pointercancel','blur','click']){
      button.addEventListener(event,()=>{if(active===button) hide();});
    }
    button.addEventListener('keydown',e=>{if(e.key==='Escape') hide();});
    refresh();
    return refresh;
  }
  return {bind,hide};
}

// Presentation only. Imported descriptions are rebuilt by the allowlisted description renderer.
module.exports.mount=function(plugin,root,data,rerender,sheet) {
  const R=plugin.characterRules,D=plugin.descriptionRenderer,doc=root.ownerDocument,char=data.char,scores=data.stats,m=R.metrics(char,scores);
  const q=(s,e=root)=>e.querySelector(s),all=(s,e=root)=>[...e.querySelectorAll(s)];
  const el=(tag,parent,text,cls)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;parent?.append(e);return e;};
  const change=fn=>{const local=plugin.localSession(data);plugin.trackerUndo(data,local);fn(local);plugin.saveLocalSession(data,local);};
  const notify=()=>plugin.notifySessionViews(char.id);
  const btn=(parent,label,fn)=>{const b=el('button',parent,label,'dndcustom-session-button');b.type='button';b.addEventListener('click',e=>{e.stopPropagation();try{fn();}catch(error){plugin.showTrackerNotice(error.message);}});return b;};
  const previews=rollPreviews(root);
  const payments=new WeakMap();
  function payment(line,plan,reason,selector){
    const active=state.pendingUses[plan.id];
    const pay=step=>{
      if(selector)plan.source=selector.value;
      plugin.cardUse(data,plan,step);
    };
    const resource=state.resources[plan.resourceKey];
    const preview=()=>active?'Already paid for this use':selector?
      'Uses '+(selector.selectedOptions[0]?.textContent||'selected slot'):
      'Uses '+plan.cost+' '+(resource?.name||plan.name);
    const control=(label,step)=>btn(line,label,()=>{pay(step);notify();});
    if(plan.strikes>1){
      const taken=R.actionsTaken(active,plan.strikes);
      const blocked=active?'':reason;
      const attackBlocked=taken>=plan.strikes?'Reset to start another use':blocked;
      el('strong',line,'Actions '+taken+'/'+plan.strikes,'dndcustom-resource-count');
      control('Reset','reset').disabled=!active;
      if(!plan.hasAttack)control('Use','use').disabled=!!attackBlocked;
      if(blocked)el('strong',line,blocked,'dndcustom-unavailable');
      payments.set(line,{multi:true,pay,blocked,attackBlocked,preview:()=>active||!plan.resourceKey?
        'Action '+(taken+1)+' of '+plan.strikes:preview()});
      return;
    }
    payments.set(line,{pay,preview,selector,blocked:active?'':reason,awaiting:active?.awaitingDamage});
    if(active){
      el('span',line,'Paid','dndcustom-session-status');
      if(active.awaitingDamage)control('Miss','miss');
      control('Finish','finish');
    }else if(reason){
      el('strong',line,reason,'dndcustom-unavailable');
    }else if(selector||(!plan.hasAttack&&!plan.hasEffect)){
      control(selector?'Cast':'Use','use');
    }
  }
  function casting(line,item,info){
    const spell=item.spell,d=spell.definition,id='spell:'+item.key;
    const ready=spell.alwaysPrepared||!d.level||(state.prepared[item.key]??(spell.prepared||item.source!=='class'));
    const choices=plugin.spellChoices(local,item);
    const active=state.pendingUses[id];
    const select=el('select',line,undefined,'dndcustom-slot-choice');
    select.setAttribute('aria-label','Cast '+d.name+' using');
    const selected=active?.source||choices.find(c=>c.left>0)?.value;
    for(const c of choices){
      const option=el('option',select,c.label);
      option.value=c.value;
      option.disabled=!c.left&&active?.source!==c.value;
      option.selected=c.value===selected;
    }
    if(selected)select.value=selected;
    select.hidden=!choices.length||selected==='cantrip';
    select.disabled=!!active||!ready||!selected;
    const reason=!ready?'Not prepared':!selected?(d.level?'No eligible slots or free uses':'No uses left'):'';
    if(selected!=='cantrip'||reason){
      payment(line,{id,spellKey:item.key,name:d.name,hasAttack:info.requiresAttack,hasEffect:!!info.dice},reason,select);
    }else{
      btn(line,'Cast',()=>{plugin.castLocalSpell(data,item.key,'cantrip');notify();});
    }
    spellRolls(line,item,info,select);
  }
  function rollButton(parent,caption,describe){
    const gate=payments.get(parent);
    const button=btn(parent,caption,()=>{
      const {dice,bonus,label,check}=describe();
      gate?.pay(check?'attack':'effect');
      if(check) sheet.rollD20(bonus,label);
      else if(dice){
        if(gate?.strike)sheet.rollDamage(gate.strike.dice,gate.strike.bonus,gate.strike.name);
        sheet.rollDamage(dice,bonus,label);
      }
      else plugin.showTrackerNotice(label+' '+bonus);
      if(gate)notify();
    });
    const reason=gate?.blocked||gate?.attackBlocked||(gate?.awaiting&&describe().check?'Resolve damage or select Miss':'');
    if(reason){
      button.disabled=true;
      button.title=reason;
      button.setAttribute('aria-description',reason);
      return {button,refresh:()=>{}};
    }
    const refresh=previews.bind(button,()=>{
      const roll=describe();
      return gate?{...roll,parts:[...(roll.parts||[]),gate.preview()]}:roll;
    });
    gate?.selector?.addEventListener('change',refresh);
    return {button,refresh};
  }
  function spellRolls(parent,sourceItem,info,castSource){
    const definition=sourceItem.spell.definition;
    const name=definition.name;
    const ability=R.ABILITY_NAMES[info.ability-1]||'Spellcasting ability';
    const abilityLine=ability+' '+R.signed(info.abilityMod);
    if(info.requiresAttack){
      rollButton(parent,'ATK '+R.signed(info.attack),()=>({
        label:name+' Spell Attack',dice:'1d20',check:true,bonus:info.attack,
        parts:[abilityLine,'Proficiency '+R.signed(info.attack-info.abilityMod)]
      }));
    }
    if(!info.dice) return;
    let selected=info;
    const {button,refresh}=rollButton(parent,'',()=>{
      const parts=[];
      if(selected.kind==='healing'){
        parts.push(abilityLine);
        const extra=selected.bonus-selected.abilityMod;
        if(extra) parts.push('Disciple of Life '+R.signed(extra));
      }
      return {label:name+' '+selected.kind,dice:selected.dice,bonus:selected.bonus,parts};
    });
    function update(){
      const level=Number(castSource?.value?.split(':')[1]);
      if(level) selected=R.spellInfo(char,sourceItem,scores,level);
      else selected=info;
      button.textContent=(selected.kind==='healing'?'Heal ':'DMG ')+selected.dice+(selected.bonus?R.signed(selected.bonus):'');
      refresh();
    }
    castSource?.addEventListener('change',update);
    update();
  }
  const section=(parent,title)=>{const s=el('section',parent,undefined,'dndcustom-cs-section');el('div',s,title,'dndcustom-cs-section-hdr');return s;};
  const detail=(parent,title,description)=>{const d=el('details',parent,undefined,'dndcustom-reference-detail');el('summary',d,title);if(description){const body=el('div',d,undefined,'dndcustom-reference-description');D.render(body,description);}return d;};
  const link=(parent,label,url)=>{const a=el('a',parent,label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;};
  const subfilters=(parent,key,choices,onChange)=>{
    const bar=el('div',parent,undefined,'dndcustom-filter-row');bar.setAttribute('aria-label',key.replace(/^dnd-custom-/,'').split('-filter-')[0]+' filters');
    let selected=plugin.pluginState.get(key)||choices[0][0];if(!choices.some(([value])=>value===selected))selected=choices[0][0];
    const buttons=[];const paint=()=>buttons.forEach(b=>b.button.setAttribute('aria-pressed',String(b.value===selected)));
    for(const [value,label]of choices){const button=btn(bar,label,()=>{selected=value;plugin.pluginState.set(key,value);paint();onChange(value);});button.classList.add('dndcustom-subtab');buttons.push({value,button});}
    paint();return {bar,value:()=>selected};
  };
  const pills=new Map(all('.dndcustom-cs-pill').map(p=>[q('.dndcustom-cs-pill-label',p)?.textContent,q('.dndcustom-cs-pill-value',p)]));
  if(pills.get('AC'))pills.get('AC').textContent=String(m.ac);
  if(pills.get('Speed'))pills.get('Speed').textContent=m.speed+' ft.';
  const initiative=pills.get('Initiative');
  if(initiative){
    const bonus=R.signed(m.initiative);
    const {button:roll}=rollButton(null,bonus,()=>({label:'Initiative',dice:'1d20',check:true,bonus:m.initiative}));
    roll.className='dndcustom-mm-roll';
    roll.setAttribute('aria-label','Roll initiative '+bonus);
    initiative.replaceChildren(roll);
  }
  const local=plugin.localSession(data),state=local.state,profile=local.profile;
  // Passive senses and spellcasting numbers are derived from the same active modifiers.
  const skillBonus=name=>{const row=all('.dndcustom-cs-skill-row').find(r=>q('.dndcustom-cs-skill-lbl',r)?.textContent===name);return Number(q('.dndcustom-cs-roll-btn',row||root)?.textContent)||0;};
  const overview=el('div',null,undefined,'dndcustom-character-overview');
  const restTools=el('div',overview,undefined,'dndcustom-rest-tools');btn(restTools,'Short Rest',()=>plugin.openRestDialog('short',data));btn(restTools,'Long Rest',()=>plugin.openRestDialog('long',data));
  const passives=el('div',overview,undefined,'dndcustom-session-line');el('span',passives,'Passive Perception '+(10+skillBonus('Perception'))+' · Investigation '+(10+skillBonus('Investigation'))+' · Insight '+(10+skillBonus('Insight')));
  const hasDarkvision=Object.values(char.modifiers||{}).flat().find(v=>v.subType==='darkvision'&&v.value);
  if(hasDarkvision)el('div',overview,'Darkvision '+hasDarkvision.value+' ft.','dndcustom-session-status');
  const inspiration=el('label',overview,undefined,'dndcustom-inspiration');const inspire=el('input',inspiration);inspire.type='checkbox';inspire.checked=state.inspiration??!!char.inspiration;inspiration.append(' Heroic Inspiration');inspire.addEventListener('change',()=>{change(l=>{l.state.inspiration=inspire.checked;});notify();});
  const conditions=detail(overview,'Conditions & Exhaustion');
  const selected=state.conditions??(char.conditions||[]).map(c=>c.name).filter(Boolean);
  el('p',conditions,'Local condition reminders; their rules effects are not applied automatically.','dndcustom-session-status');
  for(const name of ['Blinded','Charmed','Deafened','Frightened','Grappled','Incapacitated','Invisible','Paralyzed','Petrified','Poisoned','Prone','Restrained','Stunned','Unconscious']){const label=el('label',conditions,undefined,'dndcustom-condition-option'),c=el('input',label);c.type='checkbox';c.checked=selected.includes(name);label.append(name);c.addEventListener('change',()=>{change(l=>{const values=new Set(l.state.conditions||selected);c.checked?values.add(name):values.delete(name);l.state.conditions=[...values];});});}
  const ex=el('label',conditions,'Exhaustion '),exInput=el('input',ex);exInput.type='number';exInput.min='0';exInput.max='6';exInput.value=String(state.exhaustion??0);exInput.setAttribute('aria-label','Exhaustion level');exInput.addEventListener('change',()=>{const n=Number(exInput.value);if(Number.isInteger(n)&&n>=0&&n<=6)change(l=>{l.state.exhaustion=n;});});
  const coreStats=all('.dndcustom-cs-section').find(s=>q('.dndcustom-cs-core-row',s));if(coreStats)coreStats.after(overview);
  const flow=q('.dndcustom-mm-flow');
  const oldSections=all('.dndcustom-cs-section');const byTitle=t=>oldSections.find(s=>q('.dndcustom-cs-section-hdr',s)?.textContent===t);
  const oldActions=byTitle('Actions'),spells=byTitle('Spellcasting'),inventory=byTitle('Equipment'),currency=byTitle('Currency');
  const oldTraits=byTitle('Traits'),oldClasses=byTitle('Class Features'),oldNotes=all('.dndcustom-mm-details').find(d=>q('summary',d)?.textContent==='Session Notes'),rollLog=all('.dndcustom-mm-details').find(d=>q('summary',d)?.textContent==='Roll Log');
  const footer=q('.dndcustom-mm-tools');
  const nav=el('div',flow,undefined,'dndcustom-character-tabs');nav.setAttribute('role','tablist');nav.setAttribute('aria-label','Character sheet sections');
  const views=el('div',flow,undefined,'dndcustom-character-panels'),seq=++plugin.sheetSequence|| (plugin.sheetSequence=1),tabs=[];
  const addTab=(key,label)=>{const button=el('button',nav,label,'dndcustom-character-tab');button.type='button';button.setAttribute('role','tab');button.id='dnd-tab-'+seq+'-'+key;const panel=el('div',views,undefined,'dndcustom-character-panel');panel.id='dnd-panel-'+seq+'-'+key;panel.dataset.section=key;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);button.setAttribute('aria-controls',panel.id);tabs.push({key,button,panel});return panel;};
  const actionPanel=addTab('actions','Actions'),spellPanel=addTab('spells','Spells'),inventoryPanel=addTab('inventory','Inventory'),featurePanel=addTab('features','Features & Traits'),backgroundPanel=addTab('background','Background'),notePanel=addTab('notes','Notes'),extraPanel=addTab('extras','Extras');
  // The same action-economy groups and filters used by D&D Beyond.
  const actions=section(actionPanel,'Actions');
  const actionList=plugin.characterActions(char,scores);
  if(char._featureRules?.review?.length){
    const review=el('details',actions,undefined,'dndcustom-reference-detail');
    el('summary',review,'Feature interactions needing review ('+char._featureRules.review.length+')');
    el('p',review,'Check the original feature text for '+char._featureRules.review.join(', ')+'. Unconfirmed effects are not applied. Refresh with local Colibri running to retry.');
  }
  const summary=el('div',actions,undefined,'dndcustom-session-line');
  for(const key of new Set(actionList.map(a=>a.resourceKey).filter(Boolean))){
    const r=state.resources[key];if(!r)continue;
    const count=el('span',summary,r.name+' '+Math.max(0,r.max-r.used)+'/'+r.max,'dndcustom-resource-count');
    count.title=r.reset==='short'?'Short rest':r.reset==='long'?'Long rest':'Manual recovery';
  }
  for(const [pool,limits,spent] of [['Level ',profile.slotMax,local.used],['Pact level ',profile.pactMax,state.pactUsed]]){
    for(const [level,max] of Object.entries(limits))if(max>0)el('span',summary,pool+level+' slots '+Math.max(0,max-(spent[level]||0))+'/'+max,'dndcustom-resource-count');
  }
  const filterKey='dnd-custom-actions-filter-'+char.id;
  let actionFilter=plugin.pluginState.get(filterKey)||'All';
  const actionControls=el('div',actions,undefined,'dndcustom-filter-row');actionControls.setAttribute('aria-label','Action filters');
  const actionBody=el('div',actions),actionRows=[],groups=new Map(),filterButtons=[];let combat;
  for(const [group,title] of [['Action','Actions'],['Bonus Action','Bonus Actions'],['Reaction','Reactions'],['Other','Other']]){
    const container=el('section',actionBody,undefined,'dndcustom-action-group');container.dataset.group=group;
    el('div',container,title+(group==='Action'?' · Attacks per Action: '+(R.activeFeatures(char).some(f=>f.definition.name==='Extra Attack')?2:1):''),'dndcustom-cs-section-hdr');
    groups.set(group,container);
  }
  const matches=(row)=>actionFilter==='All'||actionFilter==='Attack'&&row.dataset.attack==='true'||actionFilter==='Limited Use'&&row.dataset.limited==='true'||row.dataset.group===actionFilter;
  const filterActions=()=>{for(const row of actionRows)row.hidden=!matches(row);for(const container of groups.values())container.hidden=![...container.querySelectorAll('.dndcustom-action-card')].some(r=>!r.hidden);for(const {label,button}of filterButtons)button.setAttribute('aria-pressed',String(actionFilter===label));if(combat)combat.hidden=['Attack','Limited Use'].includes(actionFilter);};
  for(const label of ['All','Attack','Action','Bonus Action','Reaction','Other','Limited Use']){
    const button=btn(actionControls,label,()=>{actionFilter=label;plugin.pluginState.set(filterKey,label);filterActions();});button.classList.add('dndcustom-subtab');filterButtons.push({label,button});
  }
  const modifierLines=terms=>(terms||[]).map(term=>term.label+' '+R.signed(term.value));
  const actionRolls=(line,action)=>{
    const damageLines=modifierLines(action.damageTerms);
    if(action.dieSource && action.dice) damageLines.unshift(action.dieSource+' die '+action.dice);
    if(action.attack!=null) rollButton(line,'ATK '+R.signed(action.attack),()=>({
      label:action.name+' Attack',check:true,dice:'1d20',bonus:action.attack,parts:modifierLines(action.attackTerms)
    }));
    const caption=action.kind==='healing'?'Heal ':action.kind==='reduction'?'Reduce ':'DMG ';
    const bonus=action.bonus||0;
    const suffix=bonus?R.signed(bonus):'';
    if(action.dice||action.kind==='damage'){
      rollButton(line,caption+(action.dice?action.dice+suffix:String(bonus)),()=>({
        label:action.name+' '+action.kind,dice:action.dice,bonus,parts:damageLines
      }));
    }
    if(action.versatile) rollButton(line,'Two hands '+action.versatile+suffix,()=>({
      label:action.name+' (two hands)',dice:action.versatile,bonus,
      parts:['Versatile die '+action.versatile,...modifierLines(action.damageTerms)]
    }));
  };
  for(const action of actionList) {
    const card=el('div',groups.get(action.group)||groups.get('Other'),undefined,'dndcustom-action-card');card.dataset.actionId=action.id;card.dataset.group=action.group;card.dataset.attack=String(action.attack!==null&&action.attack!==undefined||!!action.source?.displayAsAttack);card.dataset.limited=String(!!action.resourceKey);actionRows.push(card);
    const line=el('div',card,undefined,'dndcustom-session-line');el('strong',line,action.name);if(action.range)el('span',line,action.range,'dndcustom-session-status');
    if(action.resourceKey||action.strikes>1){
      const r=state.resources[action.resourceKey],left=r?Math.max(0,r.max-r.used):0;
      const cost=action.cost||action.limitedUse?.minNumberConsumed||1;
      const name=r?.name||'Ki / Focus';
      if(r)el('span',line,(action.cost?cost+' '+name+' \u00b7 ':'')+left+'/'+r.max+' left \u00b7 '+(r.reset==='short'?'Short rest':r.reset==='long'?'Long rest':'Manual recovery'),'dndcustom-session-status');
      if(!action.pool){
        payment(line,{id:action.id,name:action.name,resourceKey:action.resourceKey,cost,strikes:action.strikes,
          hasAttack:action.attack!=null,hasEffect:!!action.dice||action.kind==='damage'},
          !action.resourceKey||left>=cost?'':!left?'No '+name+' left':'Not enough '+name);
      }
      if(r&&(!action.cost||action.pool)){
        const pips=el('div',card,undefined,'dndcustom-session-line');
        for(let i=0;i<r.max;i++){
          const spent=i<r.used;
          const pip=btn(pips,spent?'\u25cb':'\u25cf',()=>{
            change(l=>{const current=l.state.resources[action.resourceKey];
              current.used=Math.max(0,Math.min(current.max,current.used+(spent?-1:1)));});
            notify();
          });
          pip.title=(spent?'Recover':'Spend')+' one '+name;
          pip.setAttribute('aria-label',pip.title);
        }
      }
    }
    actionRolls(line,action);
    for(const link of action.links||[]){
      const target=actionList.find(a=>a.id===link.target);
      if(!target)continue;
      const active=state.pendingUses[action.id],pool=state.resources[action.resourceKey];
      const extra=el('div',card,undefined,'dndcustom-session-line');
      const counter=active?.links?.[target.id]||0;
      const strike=link.kind==='augment'?action:null;
      const explanation=strike?'Includes strike damage on hit, once per turn':'Replaces one strike';
      const cost=action.cost||action.limitedUse?.minNumberConsumed||1;
      const price=link.cost?'+'+link.cost+' '+pool?.name:'No extra point';
      const block=plugin.linkUnavailable(action,link,active)||payments.get(line)?.blocked||
        (link.cost&&pool.max-pool.used<link.cost+(active?0:cost)?'Not enough '+pool.name:'');
      payments.set(extra,{blocked:block,strike,preview:()=>active?price:payments.get(line).preview()+' \u00b7 '+price,
        pay:()=>plugin.cardUse(data,{id:action.id,target:target.id,name:action.name,strikes:action.strikes,
          resourceKey:action.resourceKey,cost},'linked')});
      const caption=target.name+' '+target.dice+(target.bonus?R.signed(target.bonus):'');
      const baseParts=strike?['Plus strike '+strike.dice+R.signed(strike.bonus),...modifierLines(strike.damageTerms)]:[];
      rollButton(extra,caption,()=>({label:target.name,dice:target.dice,bonus:target.bonus,
        parts:[...modifierLines(target.damageTerms),...baseParts,link.feature,explanation]}));
      el('span',extra,explanation+' \u00b7 '+counter+'/'+link.limit+' \u00b7 '+price,'dndcustom-session-status');
    }
    if(action.description)detail(card,'Details',R.resolvedRichDescription(action.richDescription||action.source?.description||action.description,char,scores,R.activeFeatures(char).find(f=>f.definition.id===action.source?.componentId)));
  }
  const dodge=el('div',groups.get('Action'),undefined,'dndcustom-action-card');
  dodge.dataset.group='Action';actionRows.push(dodge);
  el('strong',dodge,'Dodge');
  el('p',dodge,'Until the start of your next turn, attackers you can see have disadvantage against you, and you have advantage on Dexterity saves. You lose these benefits if incapacitated or if your speed is 0.');
  // Spell attacks and limited-use granted spells sit in their casting-time group.
  for(const item of profile.spells){const s=item.spell,d=s.definition,level=d.level||0,ready=s.alwaysPrepared||level===0||(state.prepared[item.key]??(s.prepared||item.source!=='class')),limited=s.limitedUse?.maxUses>0;if(!ready||!d.requiresAttackRoll&&!limited)continue;
    const group=({1:'Action',3:'Bonus Action',4:'Reaction'})[d.activation?.activationType]||'Other';
    const row=el('div',groups.get(group),undefined,'dndcustom-action-card');row.dataset.actionId='spell:'+item.key;row.dataset.group=group;row.dataset.attack=String(!!d.requiresAttackRoll);row.dataset.limited=String(limited);row.dataset.spell=d.name;actionRows.push(row);
    const line=el('div',row,undefined,'dndcustom-session-line');el('strong',line,d.name);el('span',line,'Spell · '+(d.level||'Cantrip'),'dndcustom-session-status');const info=R.spellInfo(char,item,scores);
    casting(line,item,info);
    if(d.description)detail(row,'Details',d.description);
  }
  filterActions();
  combat=detail(actions,'Actions in Combat','Attack · Dash · Disengage · Dodge · Grapple · Help · Hide · Improvise · Influence · Magic · Ready · Search · Shove · Study · Utilize. Reactions include Opportunity Attack; other activities include interacting with an object.');
  filterActions();
  if(rollLog)actionPanel.append(rollLog);
  oldActions?.remove();
  // Spells retain their original expansion/fallback handlers and new preparation/casting controls.
  if(spells){spellPanel.append(spells);const header=q('.dndcustom-cs-section-hdr',spells);if(header)header.textContent='Spellcasting';
    const castingClasses=(char.classes||[]).filter(c=>c.definition?.canCastSpells||c.subclassDefinition?.canCastSpells);
    for(const c of castingClasses){const ability=c.definition.spellCastingAbilityId||c.subclassDefinition?.spellCastingAbilityId||5,bonus=R.mod(scores[R.ABILITIES[ability-1]]),line=el('p',null,c.definition.name+': '+R.ABILITIES[ability-1].toUpperCase()+' '+R.signed(bonus)+' · Spell attack '+R.signed(bonus+m.pb)+' · Save DC '+(8+m.pb+bonus),'dndcustom-spellcasting-summary');header.after(line);}
    const controls=el('div',null,undefined,'dndcustom-filter-row');header.after(controls);const search=el('input',controls);search.type='search';search.placeholder='Find a spell';search.setAttribute('aria-label','Find a spell');
    const preparation=new Map();
    for(const caster of castingClasses){
      const {known,limit}=plugin.preparationSummary(data,local,caster.id);
      const name=caster.definition.name,count=known.length;
      const fraction=count+'/'+(limit||'?');
      preparation.set(caster.id,name+' '+fraction+' prepared');
    }
    if(castingClasses.length&&(char._customSupplement?.status==='partial'||!char._customSupplement?.classes?.length))
      el('p',controls,'The class spell list may be incomplete. Refresh from D&D Beyond to retry.','dndcustom-session-status');
    const levels=[...new Set(profile.spells.map(s=>Number(s.spell.definition.level||0)))].sort((a,b)=>a-b);
    const ordinal=n=>n===1?'1st':n===2?'2nd':n===3?'3rd':n+'th';let spellLevel='all';
    const levelFilters=subfilters(spells,'dnd-custom-spells-filter-'+char.id,[['all','All'],...levels.map(n=>[String(n),n===0?'Cantrip':ordinal(n)])],value=>{spellLevel=value;filter();});controls.after(levelFilters.bar);spellLevel=levelFilters.value();
    const rows=all('.dndcustom-cs-spell-row',spells);
    const spellGroups=[];
    const filter=()=>{
      const query=search.value.trim().toLowerCase();
      for(const group of spellGroups){
        let visible=0,unprepared=0;
        for(const {row,desc,level,name,ready} of group.entries){
          row.hidden=(spellLevel!=='all'&&level!==spellLevel)||!name.includes(query);
          if(desc)desc.hidden=row.hidden;
          if(!row.hidden){visible++;if(!ready)unprepared++;}
        }
        group.heading.hidden=!visible;
        if(!group.dropdown)continue;
        group.dropdown.hidden=!unprepared;
        group.summary.textContent='Unprepared ('+unprepared+')';
        if(query){
          group.beforeSearch??=group.dropdown.open;
          group.dropdown.open=unprepared>0;
        }else if(group.beforeSearch!==undefined){
          group.dropdown.open=group.beforeSearch;
          delete group.beforeSearch;
        }
      }
    };
    search.addEventListener('input',filter);
    for(const [i,row]of rows.entries()){
      const item=profile.spells[i];if(!item)continue;const s=item.spell,d=s.definition,info=R.spellInfo(char,item,scores);const description=row.nextElementSibling;if(description?.classList.contains('dndcustom-cs-spell-desc'))D.upgrade(description,d.description);row.dataset.spell=d.name;row.dataset.spellKey=item.key;
      const time=d.activation?.activationType===3?'Bonus action':d.activation?.activationType===4?'Reaction':(d.activation?.activationTime||1)+' '+(d.activation?.activationType===6?'minute':d.activation?.activationType===7?'hour':'action');
      const range=d.range?.origin==='Touch'?'Touch':d.range?.rangeValue?d.range.rangeValue+' ft.':d.range?.origin||'—';
      const source=item.source==='class'?(char.classes||[]).find(c=>c.id===item.sourceId)?.definition.name:item.source;
      const meta=el('div',row,(d.isLegacy?'Legacy · ':'')+source+' · '+time+' · '+range+(d.ritual?' · Ritual':''),'dndcustom-spell-metadata');
      const outcome=el('div',row,undefined,'dndcustom-session-line');outcome.addEventListener('click',e=>e.stopPropagation());
      if(!info.requiresAttack && info.requiresSave) el('span',outcome,(info.save||'Save')+' DC '+info.dc);
      casting(outcome,item,info);
      const duration=d.duration?.durationType==='Instantaneous'?'Instantaneous':d.duration?.durationInterval?d.duration.durationInterval+' '+d.duration.durationUnit:d.duration?.durationType||'';
      if(duration)meta.append(' · '+duration);
      const components=(d.components||[]).map(n=>({1:'V',2:'S',3:'M'})[n]).filter(Boolean).join(', ');if(components){meta.append(' · '+components);meta.title='Components: '+components+(d.componentsDescription?' ('+d.componentsDescription+')':'');}
    }
    // Capture the original row/description pairs before moving any nodes.
    const headings=all('.dndcustom-cs-spell-lvl-hdr',spells);
    const byRow=new Map(rows.map((row,i)=>[row,profile.spells[i]]));
    for(const heading of headings){
      const group={heading,entries:[]};
      spellGroups.push(group);
      let last=heading;
      for(let node=heading.nextElementSibling;node&&!node.classList.contains('dndcustom-cs-spell-lvl-hdr');node=node.nextElementSibling){
        const item=byRow.get(node);
        if(!item)continue;
        const s=item.spell,d=s.definition;
        const ready=s.alwaysPrepared||!d.level||(state.prepared[item.key]??(s.prepared||item.source!=='class'));
        const next=node.nextElementSibling;
        const desc=next?.classList.contains('dndcustom-cs-spell-desc')?next:null;
        group.entries.push({row:node,desc,sourceId:item.sourceId,level:String(d.level||0),name:d.name.toLowerCase(),ready});
        last=desc||node;
      }
      const pending=group.entries.filter(entry=>!entry.ready);
      if(!pending.length)continue;
      group.dropdown=el('details',null,undefined,'dndcustom-unprepared');
      group.summary=el('summary',group.dropdown);
      last.after(group.dropdown);
      for(const sourceId of new Set(pending.map(entry=>entry.sourceId))){
        if(preparation.has(sourceId))el('strong',group.dropdown,preparation.get(sourceId),'dndcustom-preparation-inline');
      }
      for(const {row,desc} of pending){
        group.dropdown.append(row);
        if(desc)group.dropdown.append(desc);
      }
    }
    filter();
  }else el('p',spellPanel,'No spells are present in the imported character.');
  // Inventory edits affect the effective character, including AC, movement and weapon actions.
  const inv=section(inventoryPanel,'Inventory'),equip=plugin.readTracker('dnd-custom-eq-'+char.id,{}),rawInventory=(data.raw||char).inventory||[];
  const count=el('p',inv,undefined,'dndcustom-session-status');const weight=char.inventory.reduce((n,i)=>n+(i.definition?.weight||0)*Number(state.quantities?.[i.id]??i.quantity??1),0);count.textContent='Weight carried: '+weight.toFixed(1)+' lb.';
  const invSearch=el('input',inv);invSearch.type='search';invSearch.placeholder='Find an item';invSearch.setAttribute('aria-label','Find an inventory item');const invRows=[];
  let inventoryFilter='all';const containers=char.inventory.filter(i=>i.definition?.isContainer);
  const invFilters=subfilters(inv,'dnd-custom-inventory-filter-'+char.id,[['all','All'],['equipment','Equipment'],...containers.map(i=>['container:'+i.id,i.definition.name]),['attunement','Attunement']],value=>{inventoryFilter=value;filterInventory();});inventoryFilter=invFilters.value();invSearch.after(invFilters.bar);
  const emptyInventory=el('p',inv,'No items match this view.','dndcustom-session-status');
  for(const [index,item]of char.inventory.entries()){
    const d=item.definition||{},card=el('div',inv,undefined,'dndcustom-inventory-card');invRows.push(card);card.dataset.name=(d.name||'').toLowerCase();card.dataset.itemId=String(item.id);card.dataset.containerId=String(item.containerEntityId||char.id);card.dataset.isContainer=String(!!d.isContainer);card.dataset.canAttune=String(!!d.canAttune);
    const line=el('div',card,undefined,'dndcustom-session-line');el('strong',line,d.name||'Unnamed item');
    const weapon=R.weaponAction(item,char,scores,m);
    if(weapon)actionRolls(line,weapon);
    else if((item.quantity??1)>0){
      const check=detail(card,'Item ability check');
      const ability=el('select',check);ability.setAttribute('aria-label','Ability for '+d.name);
      for(const key of R.ABILITIES)el('option',ability,key.toUpperCase()+' '+R.signed(R.mod(scores[key]))).value=key;
      const label=el('label',check),trained=el('input',label);trained.type='checkbox';
      label.append(' Add proficiency (+'+m.pb+')');
      const tool=rollButton(check,'Roll check',()=>{
        const modifier=R.mod(scores[ability.value]);
        const parts=[ability.value.toUpperCase()+' '+R.signed(modifier)];
        if(trained.checked) parts.push('Proficiency '+R.signed(m.pb));
        return {label:d.name+' '+ability.value.toUpperCase()+' check',dice:'1d20',check:true,
          bonus:modifier+(trained.checked?m.pb:0),parts};
      });
      ability.addEventListener('change',tool.refresh);
      trained.addEventListener('change',tool.refresh);
    }
    if(d.canEquip!==false)btn(line,item.equipped?'Equipped':'Equip',()=>{const values=plugin.readTracker('dnd-custom-eq-'+char.id,{});values[item.id]=!item.equipped;plugin.pluginState.set('dnd-custom-eq-'+char.id,JSON.stringify(values));notify();});
    const qtyLabel=el('label',line,'Qty '),quantity=el('input',qtyLabel);quantity.type='number';quantity.min='0';quantity.max='99999';quantity.value=String(state.quantities?.[item.id]??item.quantity??1);quantity.setAttribute('aria-label',(d.name||'Item')+' quantity');quantity.addEventListener('change',()=>{const n=Number(quantity.value);if(!Number.isInteger(n)||n<0||n>99999)return;change(l=>{l.state.quantities||={};l.state.quantities[item.id]=n;});notify();});
    if(d.canAttune)btn(line,item.isAttuned?'Attuned':'Attune',()=>{const current=char.inventory.filter(i=>i.isAttuned).length;if(!item.isAttuned&&current>=3)throw Error('Three items are already attuned.');change(l=>{l.state.attuned||={};l.state.attuned[item.id]=!item.isAttuned;});notify();});
    el('span',line,(d.weight||0)+' lb. each','dndcustom-session-status');
    const source=rawInventory.find(i=>i.id===item.containerEntityId);if(source)el('div',card,'Container: '+source.definition.name,'dndcustom-session-status');
    if(d.description)detail(card,'Details',d.description);
    const lookup=inventory&&all('.dndcustom-cs-eq-row',inventory)[index]?.querySelector('.dndcustom-cs-info-btn');if(lookup)line.append(lookup);
  }
  function filterInventory(){for(const row of invRows){const match=inventoryFilter==='all'||inventoryFilter==='equipment'&&row.dataset.isContainer!=='true'&&row.dataset.containerId===String(char.id)||inventoryFilter==='attunement'&&row.dataset.canAttune==='true'||inventoryFilter.startsWith('container:')&&row.dataset.containerId===inventoryFilter.slice(10);row.hidden=!match||!row.dataset.name.includes(invSearch.value.toLowerCase());}emptyInventory.hidden=invRows.some(r=>!r.hidden);emptyInventory.textContent=inventoryFilter==='attunement'?'No items requiring attunement.':inventoryFilter.startsWith('container:')?'This container is empty.':'No items match this view.';}
  invSearch.addEventListener('input',filterInventory);filterInventory();
  const coins=section(inventoryPanel,'Currency');for(const unit of ['cp','sp','ep','gp','pp']){const label=el('label',coins,unit.toUpperCase()+' ','dndcustom-coin-edit'),input=el('input',label);input.type='number';input.min='0';input.value=String(state.currency?.[unit]??char.currencies?.[unit]??0);input.setAttribute('aria-label',unit.toUpperCase());input.addEventListener('change',()=>{const n=Number(input.value);if(Number.isInteger(n)&&n>=0)change(l=>{l.state.currency||={};l.state.currency[unit]=n;});});}
  inventory?.remove();currency?.remove();
  // Full current-level class features; future-level entries are never presented as granted.
  const features=section(featurePanel,'Features & Traits');
  let featureFilter='all';const featureGroups=[];const featureFilters=subfilters(features,'dnd-custom-features-filter-'+char.id,[['all','All'],['class','Class Features'],['species','Species Traits'],['feats','Feats']],value=>{featureFilter=value;filterFeatures();});featureFilter=featureFilters.value();
  function filterFeatures(){for(const group of featureGroups)group.hidden=featureFilter!=='all'&&group.dataset.featureKind!==featureFilter;}

  for(const c of char.classes||[]){const group=section(features,c.definition.name+' '+c.level+(c.subclassDefinition?.name?' · '+c.subclassDefinition.name:''));group.dataset.featureKind='class';featureGroups.push(group);for(const f of R.activeFeatures(char).filter(f=>f.classId===c.id)){const description=f.definition.name==='Proficiencies'&&c.isStartingClass===false?f.definition.multiClassDescription||f.definition.description:f.definition.description;detail(group,f.definition.name,R.resolvedRichDescription(description,char,scores,f));}}
  const raceGroup=section(features,'Species Traits');raceGroup.dataset.featureKind='species';const featGroup=section(features,'Feats');featGroup.dataset.featureKind='feats';featureGroups.push(raceGroup,featGroup);filterFeatures();
  const cards=oldTraits?all('.dndcustom-cs-feat-card',oldTraits):[];
  for(const card of cards){const name=q('.dndcustom-cs-feat-hdr-name',card)?.textContent;const definition=[...(char.race?.racialTraits||[]),...(char.feats||[])].map(f=>f.definition).find(d=>d?.name===name);D.upgrade(q('.dndcustom-cs-feat-body',card),definition?.description);(char.feats||[]).some(f=>f.definition.name===name)?featGroup.append(card):raceGroup.append(card);}
  oldTraits?.remove();oldClasses?.closest('.dndcustom-mm-details')?.remove();q('.dndcustom-cs-cls-hdr')?.closest('.dndcustom-mm-details')?.remove();
  // Background and notes preserve imported data and keep local edits separate.
  const bg=section(backgroundPanel,char.background?.definition?.name||char.background?.customBackground?.name||'Background');
  if(char.background?.definition?.description){const body=el('div',bg,undefined,'dndcustom-reference-description');D.render(body,char.background.definition.description);}
  if(char.background?.definition?.featureName)detail(bg,char.background.definition.featureName,char.background.definition.featureDescription);
  for(const [key,label] of [['personalityTraits','Personality'],['ideals','Ideals'],['bonds','Bonds'],['flaws','Flaws'],['appearance','Appearance']])if(char.traits?.[key])detail(bg,label,char.traits[key]);
  const identity=['alignmentId','faith','lifestyle','hair','skin','eyes','height','weight','age','gender'].filter(k=>char[k]!==undefined&&char[k]!==null&&typeof char[k]!=='object');
  for(const key of identity.filter(k=>k!=='alignmentId'))el('p',bg,key.charAt(0).toUpperCase()+key.slice(1)+': '+char[key]);
  const notes=section(notePanel,'Notes');el('p',notes,'Imported notes are the starting point. Edits here are saved locally.','dndcustom-session-status');
  let noteFilter='all';const noteGroups=[];const noteFilters=subfilters(notes,'dnd-custom-notes-filter-'+char.id,[['all','All'],['organizations','Organizations'],['allies','Allies'],['enemies','Enemies'],['backstory','Backstory'],['other','Other']],value=>{noteFilter=value;filterNotes();});noteFilter=noteFilters.value();
  function filterNotes(){for(const group of noteGroups)group.hidden=noteFilter!=='all'&&group.dataset.noteKind!==noteFilter;}
  for(const key of ['backstory','allies','organizations','enemies','personalPossessions','otherHoldings','otherNotes']){const d=detail(notes,key.replace(/([A-Z])/g,' $1').replace(/^./,s=>s.toUpperCase()));d.dataset.noteKind=['personalPossessions','otherHoldings','otherNotes'].includes(key)?'other':key;noteGroups.push(d);const area=el('textarea',d);area.value=state.noteEdits?.[key]??R.text(char.notes?.[key]);area.setAttribute('aria-label',key+' notes');area.rows=5;area.addEventListener('input',()=>{const l=plugin.localSession(data);l.state.noteEdits||={};l.state.noteEdits[key]=area.value;plugin.saveLocalSession(data,l);});}
  if(oldNotes){oldNotes.open=true;oldNotes.dataset.noteKind='other';noteGroups.push(oldNotes);notePanel.append(oldNotes);}filterNotes();
  const extras=section(extraPanel,'Extras');const importedCreatures=char.creatures||[],extraCards=[];
  const types=['Familiar','Mount','Pet','Summoned','Sidekick','Misc'];const groupNames={2:'Familiar',4:'Mount',5:'Pet',6:'Summoned',7:'Misc',11:'Sidekick'};
  let extraFilter='all';const extraFilters=subfilters(extras,'dnd-custom-extras-filter-'+char.id,[['all','All'],...types.map(t=>[t,t])],value=>{extraFilter=value;filterExtras();});extraFilter=extraFilters.value();
  const emptyExtras=el('p',extras,'No extras in this group.','dndcustom-session-status');
  for(const creature of importedCreatures){const d=creature.definition||creature,card=detail(extras,d.name||creature.name||'Companion',d.description||creature.description);card.dataset.extraType=groupNames[creature.groupId]||'Misc';extraCards.push(card);}
  for(const [id,extra]of Object.entries(state.extras||{})){const card=detail(extras,extra.name+' · HP '+extra.current+'/'+extra.max,extra.notes);card.dataset.extraId=id;card.dataset.extraType=extra.type||'Misc';extraCards.push(card);const line=el('div',card,undefined,'dndcustom-session-line');for(const [label,n]of [['−1 HP',-1],['+1 HP',1]])btn(line,label,()=>{change(l=>{l.state.extras[id].current=Math.max(0,Math.min(extra.max,extra.current+n));});notify();});btn(line,'Remove local extra',()=>{change(l=>{delete l.state.extras[id];});notify();});}
  function filterExtras(){for(const card of extraCards)card.hidden=extraFilter!=='all'&&card.dataset.extraType!==extraFilter;emptyExtras.hidden=extraCards.some(c=>!c.hidden);emptyExtras.textContent=extraCards.length?'No extras in this group.':'No companions or other extras are present in the imported sheet.';}
  filterExtras();
  const extraForm=el('div',extras,undefined,'dndcustom-extra-manager');extraForm.hidden=true;
  const manageExtras=btn(extras,'Manage Extras',()=>{extraForm.hidden=!extraForm.hidden;manageExtras.setAttribute('aria-expanded',String(!extraForm.hidden));});manageExtras.setAttribute('aria-expanded','false');extraForm.before(manageExtras);
  el('p',extraForm,'Create a local extra with basic HP tracking.','dndcustom-session-status');
  const nameLabel=el('label',extraForm,'Name '),extraName=el('input',nameLabel);extraName.placeholder='Name';extraName.setAttribute('aria-label','Companion name');
  const typeLabel=el('label',extraForm,'Type '),extraType=el('select',typeLabel);extraType.setAttribute('aria-label','Extra category');for(const type of types){const option=el('option',extraType,type);option.value=type;}
  const hpLabel=el('label',extraForm,'Maximum HP '),hp=el('input',hpLabel);hp.type='number';hp.min='1';hp.value='1';hp.setAttribute('aria-label','Companion maximum HP');
  btn(extraForm,'Add extra',()=>{const n=Number(hp.value);if(!extraName.value.trim()||!Number.isInteger(n)||n<1)throw Error('Enter a name and positive maximum HP.');change(l=>{l.state.extras||={};l.state.extras['extra-'+Date.now()]={name:extraName.value.trim(),type:extraType.value,max:n,current:n,notes:''};});plugin.pluginState.set('dnd-custom-extras-filter-'+char.id,'all');notify();});
  link(extras,'Open D&D Beyond sheet','https://www.dndbeyond.com/characters/'+char.id);
  if(footer)flow.append(footer);
  function activate(key,focus=false){const selected=tabs.find(t=>t.key===key)||tabs[0];for(const tab of tabs){const on=tab===selected;tab.panel.hidden=!on;tab.button.setAttribute('aria-selected',String(on));tab.button.tabIndex=on?0:-1;}if(focus)selected.button.focus();plugin.pluginState.set('dnd-custom-tab-'+char.id,selected.key);}
  for(const [index,tab]of tabs.entries()){tab.button.addEventListener('click',()=>activate(tab.key));tab.button.addEventListener('keydown',e=>{let n;if(e.key==='ArrowRight')n=(index+1)%tabs.length;if(e.key==='ArrowLeft')n=(index+tabs.length-1)%tabs.length;if(e.key==='Home')n=0;if(e.key==='End')n=tabs.length-1;if(n!==undefined){e.preventDefault();activate(tabs[n].key,true);}});}
  activate(plugin.pluginState.get('dnd-custom-tab-'+char.id)||'actions');
  for(const button of all('.dndcustom-cs-roll-btn, .dndcustom-mm-roll')){
    if(button.hasAttribute('aria-description')) continue;
    const match=button.textContent.trim().match(/([+\-\u2212]?\d+)$/);
    if(!match) continue;
    const bonus=Number(match[1].replace('\u2212','-'));
    const skill=button.closest('.dndcustom-cs-skill-row')?.querySelector('.dndcustom-cs-skill-lbl')?.textContent;
    const label=button.title || skill || button.textContent.slice(0,match.index).trim() || 'Ability check';
    previews.bind(button,()=>({label,dice:'1d20',bonus}));
  }
  return previews.hide;
};
