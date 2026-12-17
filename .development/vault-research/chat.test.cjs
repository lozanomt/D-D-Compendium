'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),http=require('node:http');
class Plugin {
  addSettingTab(tab){this.tab=tab;}
  registerView(id,make){this.make=make;}
  addRibbonIcon(){}
}
class Element {
  constructor(tag,opts={}) {this.tag=tag;this.text=opts.text||'';this.children=[];this.value='';}
  createEl(tag,opts){const e=new Element(tag,opts);this.children.push(e);return e;}
  createDiv(o){return this.createEl('div',o);}
  createSpan(o){return this.createEl('span',o);}
  empty(){this.children=[];this.text='';}
  addClass(){} remove(){} focus(){}
  appendText(t){this.text+=t;} setText(t){this.text=t;}
  all(){return [this,...this.children.flatMap(e=>e.all())];}
}
function load(file,suffix=''){
  const obs={Plugin,PluginSettingTab:class{constructor(app){this.app=app;}},ItemView:class{},Setting:class{}};
  const c={module:{exports:{}},require:n=>n==='obsidian'?obs:require(n),Buffer,AbortController,URL,console,setTimeout,clearTimeout};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../.obsidian/plugins/',file,'main.js'),'utf8')+suffix,c);
  return c.module.exports;
}
const {Chat,chatMessages}=load('vault-research','\nmodule.exports={Chat:module.exports,chatMessages}');
const {complete}=load('ai-engine','\nmodule.exports={complete}');
async function run(){
  const bodies=[];
  const server=http.createServer((req,res)=>{
    let data='';req.on('data',d=>data+=d);
    req.on('end',()=>{
      bodies.push(JSON.parse(data));
      res.writeHead(200,{'content-type':'text/event-stream'});
      res.write('data: '+JSON.stringify({choices:[{delta:{content:'Hello **there**'}}]})+'\n\n');
      res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const cfg={scope:'local',provider:'colibri',profileId:'p',context:8192,output:512,model:'test',
      complete:(messages,o)=>complete({...cfg,colibri:true,url:new URL('http://127.0.0.1:'+server.address().port+'/v1/chat/completions'),headers:{},timeout:3000,onContent:o.onContent},messages,o.signal)};
    const api={version:2,connect:({profile})=>{assert.equal(profile.id,'p');return {...cfg};}};
    const plugin=new Chat();
    plugin.manifest={version:'test'};
    let reads=0;
    plugin.app={get vault(){reads++;throw Error('Unexpected vault access');},plugins:{getPlugin:()=>({api})},
      loadLocalStorage:k=>k==='vault-research-settings'?{adaptive:true,inference:{activeId:'p',profiles:[{id:'p',provider:'colibri'}]}}:null,
      saveLocalStorage(){},workspace:{getLeavesOfType:()=>[]}};
    plugin.onload();
    const view=plugin.make();
    view.app=plugin.app;
    const root=view.contentEl=new Element('root');
    let exported,filename;
    root.ownerDocument={
      defaultView:{Blob,URL:{createObjectURL(blob){exported=blob;return 'blob:test';},revokeObjectURL(){}},setTimeout:fn=>fn()},
      body:{appendChild(){}},createElement:()=>({click(){filename=this.download;},remove(){}})
    };
    await view.onOpen();
    const input=root.all().find(e=>e.tag==='textarea'),button=t=>root.all().find(e=>e.tag==='button'&&e.text===t);
    const send=q=>{input.value=q;return button('Send').onclick();};
    const save=button('Export chat');
    assert(save.disabled);
    assert(!root.all().some(e=>e.tag==='select'));
    await send('Hello');
    assert.deepEqual(bodies[0].messages,[{role:'user',content:'Hello'}]);
    assert.equal(bodies[0].stream,true);
    assert(root.all().some(e=>e.tag==='strong'&&e.text==='there'),JSON.stringify(root.all().map(e=>e.text)));
    await send('Who is Yidrosel? Search my vault.');
    assert.equal(bodies.length,2);
    assert.deepEqual(bodies[1].messages,[...bodies[0].messages,{role:'assistant',content:'Hello **there**'},{role:'user',content:'Who is Yidrosel? Search my vault.'}]);
    cfg.scope='changed';
    await send('New provider');
    assert.equal(bodies[2].messages.length,1);
    assert(!save.disabled);
    save.onclick();
    assert.match(filename,/^vault-research-chat-.*\.json$/);
    const data=JSON.parse(await exported.text());
    assert.equal(data.turns.length,3);
    assert.equal(data.turns[0].answer,'Hello **there**');
    assert.equal(data.turns[0].question,'Hello');
    assert.equal(data.turns[0].model,'test');
    assert(data.turns[0].firstContentMs>=0);
    assert.equal(bodies.length,3);
    button('New chat').onclick();
    assert(save.disabled);
    await send('Fresh');
    assert.equal(bodies[3].messages.length,1);
    let signal,finish;
    cfg.complete=(m,o)=>new Promise(resolve=>{signal=o.signal;finish=resolve;});
    const pending=send('Cancel me');
    assert(save.disabled);
    button('Stop').onclick();
    assert(signal.aborted);finish('late');await pending;
    assert.equal(input.value,'Cancel me');
    cfg.redact=s=>s.replaceAll('secret-key','[redacted]');
    cfg.complete=async()=>{throw Error('Bearer abc123');};
    await send('secret-key');
    save.onclick();
    const json=await exported.text();
    assert.doesNotMatch(json,/secret-key|abc123/);
    assert.deepEqual(JSON.parse(json).turns.map(t=>t.status),['completed','stopped','error']);
    cfg.complete=(m,o)=>new Promise(resolve=>{signal=o.signal;finish=resolve;});
    const old=send('Discard');
    button('New chat').onclick();finish('stale');await old;
    assert(!root.all().some(e=>e.text==='stale'));
    assert(save.disabled);
    assert.equal(chatMessages([{role:'user',content:'x'.repeat(32000)},{role:'assistant',content:'ok'}],'new',cfg).length,1);
    assert.equal(reads,0);
    await view.onClose();plugin.onunload();
    console.log('PASS direct chat, streamed rendering, history, JSON export, redaction, connection change, new chat, cancellation, context limit, zero vault reads');
  }finally{server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
