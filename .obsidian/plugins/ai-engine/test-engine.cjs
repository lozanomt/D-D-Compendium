'use strict';
// Real loopback HTTP transport; simulated Colibri responses. No inference, vault reads or model downloads.
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path'), http=require('node:http');
class Plugin {addSettingTab(tab){this.tab=tab;} registerView(){} addRibbonIcon(){} registerEvent(){}}
class PluginSettingTab {constructor(app,plugin){this.app=app;this.plugin=plugin;}}
const obs={Plugin,PluginSettingTab,ItemView:class{},TFile:class{},Setting:class {
  constructor(root){this.root=root;}
  setName(name){this.name=name;this.root.names.push(name);return this;}
  setDesc(){return this;}
  addDropdown(fn){fn(this);return this;}
  addOptions(options){if(this.name==='Model provider')this.root.options=options;return this;}
  setValue(){return this;}
  onChange(fn){if(this.name==='Model provider')this.root.choose=fn;return this;}
  addButton(){return this;}
  addText(){return this;}
  addTextArea(){return this;}
  addToggle(){return this;}
},Notice:class{}};
const ctx={module:{exports:{}},require:n=>n==='obsidian'?obs:require(n),Buffer,URL,console,setTimeout,clearTimeout,AbortController};vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'main.js'),'utf8')+'\nmodule.exports={PluginClass:module.exports,azureConfig,colibriProfile,colibriBase,colibriConfig,colibriModels,testColibri,complete};',ctx);
const R=ctx.module.exports;
const tests=[];const test=(name,fn)=>tests.push({name,fn});
let server,endpoint,requests=[],mode='ok';
const key='local-test-secret', model='local-colibri-test';
function cfg(overrides={}){return R.colibriConfig({...R.colibriProfile(),endpoint,model,...overrides},key);}
function messages(phase='verification'){return [{role:'system',content:'Keep research read-only.'},{role:'user',content:JSON.stringify({phase,responseContract:'answer-v2'})}];}
function init(saved){const p=new R.PluginClass();p.app={loadLocalStorage:k=>k==="vault-research-chat"?saved:null,saveLocalStorage:(_,prefs)=>{p.persisted=prefs;},vault:{on(){}}};p.onload();return p;}
test('settings offer only Colibri and Azure OpenAI and switch provider controls',()=>{
  const p=init({}),root={empty(){this.names=[];},createDiv(){return {style:{}};},createEl(){return {setAttribute(){}};}};
  p.app.workspace={getLeavesOfType:()=>[]};
  p.tab.containerEl=root;p.tab.display();
  assert(!root.names.includes('Connection to edit'));
  assert.deepEqual(Object.keys(root.options),['colibri','azure']);
  assert.deepEqual(root.names.filter(n=>/passage sharing/i.test(n)),['Allow passage sharing']);
  assert(root.names.includes('Discover served models'));
  root.choose('azure');
  assert.equal(p.persisted.provider,'azure');
  assert(!root.names.includes('Connection to edit'));
  assert(root.names.includes('Deployment name'));
  assert(!root.names.includes('Discover served models'));
  root.choose('colibri');
  assert.equal(p.persisted.provider,'colibri');
  assert(!root.names.includes('Deployment name'));
  assert(root.names.includes('Test Colibri inference'));
});
test('normalize root and /v1 without duplicating path',()=>{assert.equal(R.colibriBase('http://127.0.0.1:8000').href,'http://127.0.0.1:8000/v1/');assert.equal(R.colibriBase('http://localhost:8000/v1/').href,'http://localhost:8000/v1/');assert.equal(R.colibriBase('https://example.com/v1').href,'https://example.com/v1/');});
test('reject unsafe URL, remote plaintext and accidental API paths',()=>{for(const e of ['http://192.168.1.8:8000','file:///tmp/model','http://user:pass@localhost:8000','http://localhost:8000/v1?q=x','http://localhost:8000/v1#x','http://localhost:8000/v1/chat/completions'])assert.throws(()=>R.colibriBase(e));});
test('new installations default to Colibri with sharing enabled',()=>{const p=init({});assert.equal(p.preferences.provider,'colibri');assert.equal(p.preferences.colibri.endpoint,'http://127.0.0.1:8000/v1');assert.equal(p.session.colibri.consent,true);});
test('explicit sharing opt-outs survive reload independently for each provider',()=>{
  for(const provider of ['azure','colibri']){
    const p=init({passageSharing:{[provider]:false}});
    assert.equal(p.session[provider].consent,false);
    assert.equal(p.session[provider==='azure'?'colibri':'azure'].consent,true);
  }
});
test('migration keeps only supported profiles and defaults sharing on',()=>{
  for(const provider of ['azure','colibri','ollama','local','unknown']){
    const p=init({provider,azure:{model:'a'},colibri:{model:'b'},ollama:{consent:true},local:{model:'c'},scope:'Notes',folders:'Private'});
    assert.equal(p.preferences.provider,provider==='azure'?'azure':'colibri');
    assert.equal(p.persisted.azure.model,'a');assert.equal(p.persisted.colibri.model,'b');
    assert(!('local' in p.persisted || 'ollama' in p.persisted));
    assert(!('scope' in p.preferences || 'folders' in p.preferences));
    assert.deepEqual(Object.keys(p.session).sort(),['azure','colibri']);
    for(const session of Object.values(p.session))assert(!session.key&&session.consent);
  }
});
test('Azure requires HTTPS, deployment and key',()=>{
  for(const suffix of ['','/openai/v1/']){
    const cfg=R.azureConfig('https://sample.openai.azure.com'+suffix,' deployment ',' key ');
    assert.equal(cfg.url.href,'https://sample.openai.azure.com/openai/v1/chat/completions');
    assert.equal(cfg.headers['api-key'],'key');assert(!cfg.headers.Authorization);assert.equal(cfg.model,'deployment');
  }
  for(const url of ['http://sample.test','https://sample.test/v1','https://user@sample.test','https://sample.test?query=x'])assert.throws(()=>R.azureConfig(url,'a','k'));
  assert.throws(()=>R.azureConfig('https://sample.test','a',' '));
});
test('saved Colibri preferences cannot restore credentials or override the sharing setting',()=>{const p=init({provider:'colibri',colibri:{endpoint:'http://localhost:9000/v1',model:'m',context:32768,output:1024,timeout:600,key,consent:false}});assert.equal(p.preferences.colibri.context,32768);assert.equal(p.preferences.colibri.output,1024);assert.equal(p.preferences.colibri.timeout,600);assert(!('key' in p.preferences.colibri));assert.equal(p.session.colibri.key,'');assert.equal(p.session.colibri.consent,true);});
test('invalid numeric settings normalize and empty model rejected',()=>{const p=R.colibriProfile({context:3,output:90000,timeout:-1});assert.equal(p.context,16384);assert.equal(p.output,2048);assert.equal(p.timeout,300);assert.throws(()=>R.colibriConfig(p));});
test('GET models works without configured model and deduplicates IDs',async()=>{const ids=await R.colibriModels(endpoint,key);assert.deepEqual(Array.from(ids),[model]);const r=requests.at(-1);assert.equal(r.method,'GET');assert.equal(r.url,'/v1/models');assert.equal(r.auth,'Bearer '+key);assert.equal(r.body,'');});
test('model inventory rejects empty or invalid responses',async()=>{for(const m of ['empty','badlist']){mode=m;await assert.rejects(R.colibriModels(endpoint,key));}mode='ok';});
test('connection test uses only a synthetic JSON request',async()=>{assert(await R.testColibri({...R.colibriProfile(),endpoint,model},key));const p=JSON.parse(requests.at(-1).body);assert.equal(JSON.parse(p.messages.at(-1).content).test,true);assert.equal(p.enable_thinking,false);assert.equal(p.max_tokens,64);});
test('connection test rejects unavailable model and invalid JSON',async()=>{await assert.rejects(R.testColibri({...R.colibriProfile(),endpoint,model:'not-served'},key),/not advertised/);mode='nonjson';await assert.rejects(R.testColibri({...R.colibriProfile(),endpoint,model},key),/valid JSON/);mode='ok';});
test('reasoning content never used as answer; truncation and native tool calls rejected',async()=>{for(const [m,re] of [['reasoning',/no readable answer/],['length',/generation\/context limit/],['tools',/Unexpected native tool call/],['filter',/did not complete/]]){mode=m;await assert.rejects(R.complete(cfg(),messages()),re);}mode='ok';});
test('context overflow rejected before making a network request',async()=>{const n=requests.length;await assert.rejects(R.complete(cfg({context:8192}),[{role:'user',content:'x'.repeat(20000)}]),/context budget/);assert.equal(requests.length,n);});
test('auth and queue errors do not reroute or disclose configured key',async()=>{for(const m of ['auth','queue']){mode=m;const n=requests.length;await assert.rejects(R.complete(cfg(),messages()),e=>/HTTP (401|429)/.test(e.message)&&!e.message.includes(key));assert.equal(requests.length,n+1);}mode='ok';});
test('malformed HTTP JSON fails rather than returning reasoning or partial output',async()=>{mode='badjson';await assert.rejects(R.complete(cfg(),messages()),/invalid JSON/);mode='ok';});
test('abort cancels an outstanding request, pre-abort never sends request',async()=>{mode='slow';const c=new AbortController();const p=R.complete(cfg(),messages(),c.signal);setTimeout(()=>c.abort(),30);await assert.rejects(p,e=>e.name==='AbortError');const n=requests.length;await assert.rejects(R.complete(cfg(),messages(),c.signal),e=>e.name==='AbortError');assert.equal(requests.length,n);mode='ok';});
test('discussion streams only text with thinking off and stops a stalled response',async()=>{
 const engine=init({colibri:{endpoint,model}});
 const session=engine.api.connect({clientId:'vault-research',profile:{id:'speed'}});
 try{
   for(const kind of ['chat-stream','stalled-stream']){
     mode=kind;
     const parts=[];let complete=false;
     const pending=session.complete(messages(),{reasoning:'off',timeoutMs:kind==='chat-stream'?2000:200,onContent:t=>{assert(!complete);parts.push(t);}});
     if(kind==='chat-stream')assert.equal(await pending,'Silver Lantern');
     else await assert.rejects(pending,/timed out/);
     complete=true;
     assert.deepEqual(parts,kind==='chat-stream'?['Silver ','Lantern']:['Silver ']);
     const wire=JSON.parse(requests.at(-1).body);assert.equal(wire.stream,true);assert.equal(wire.enable_thinking,false);
   }
 }finally{mode='ok';}
});
test('removed provider cannot send requests or retain consent',()=>{
 const p=init({passageSharing:{ollama:true,colibri:false,azure:true}});
 assert.deepEqual(Object.keys(p.persisted.passageSharing).sort(),['azure','colibri']);
 assert.equal(p.session.colibri.consent,false);assert.equal(p.session.azure.consent,true);
 assert.throws(()=>p.api.connect({profile:{id:'local-qwen',provider:'ollama'}}),/Invalid profile provider/);
});
test('timeout stops slow request',async()=>{mode='slow';await assert.rejects(R.complete({...cfg(),timeout:35},messages()),/timed out/);mode='ok';});
test('Azure sends plain chat completions for all research stages',async()=>{
  const original=vm.runInContext('requestJSON',ctx);
  const requests=[];
  ctx.captureRequest=async(url,headers,payload)=>{requests.push(JSON.parse(JSON.stringify(payload)));return {choices:[{message:{content:'{}'}}]};};
  vm.runInContext('requestJSON=captureRequest',ctx);
  try {
    for(const phase of ['planning','answer','verification']){
      const messages=[{role:'user',content:JSON.stringify({phase})}];
      assert.equal(await R.complete({model:'deployment'},messages),'{}');
      assert.deepEqual(requests.at(-1),{model:'deployment',messages,stream:false});
    }
  } finally {ctx.captureRequest=original;vm.runInContext('requestJSON=captureRequest',ctx);}
});
test('API hides credentials and aborts requests when the engine unloads',async()=>{
 const p=init({colibri:{endpoint,model}});p.session.colibri.key=key;
 const session=p.api.connect();
 assert(!session.headers&&!session.url&&!JSON.stringify(session).includes(key));
 assert.equal(session.redact(key),'[redacted]');
 mode='slow';
 const pending=session.complete(messages());
 p.onunload();
 await assert.rejects(pending,e=>e.name==='AbortError');
 await assert.rejects(session.complete(messages()),/settings changed/);
 assert.equal(p.requests.size,0); mode='ok';
});
test('managed settings and lifecycle are independent of clients on Windows',()=>{
 const storage={'vault-research-chat':{colibriLocal:{managed:true,port:'9111',selected:'C:\\Models\\Example'},colibri:{model:'Example'}}};
 const box={...ctx,process:{platform:'win32',env:{LOCALAPPDATA:'C:\\Fake'}},module:{exports:{}},
   require:n=>n==='node:fs'?{existsSync:()=>false,readdirSync:()=>[]}:n==='node:path'?path.win32:ctx.require(n)};
 vm.createContext(box);vm.runInContext(fs.readFileSync(path.join(__dirname,'main.js'),'utf8'),box);
 const p=new box.module.exports();p.register=()=>{};
 p.app={loadLocalStorage:k=>storage[k],saveLocalStorage:(k,v)=>storage[k]=v};p.onload();
 assert.equal(p.preferences.colibriLocal.port,'9111');
 assert.equal(storage['ai-engine'].colibriLocal.selected,'C:\\Models\\Example');
 assert.throws(()=>p.api.connect(),/Start the local/);
 let stops=0;
 p.localServer.run={ready:true,connection:{model,endpoint,key},controller:new AbortController(),child:{stdin:{end(){stops++;}}}};
 assert.equal(p.api.connect({localOnly:true}).model,model);
 p.onunload();assert.equal(stops,1);
});
test('same profile ID in different clients cannot overwrite request settings',async()=>{
 const p=init({colibri:{endpoint,model}});
 const firstProfile={id:'main',name:'Check',temperature:0,context:32768,output:1024,timeout:60,reasoning:'off'};
 const secondProfile={id:'main',name:'Ideas',model:'other-model',temperature:0.7,output:2048};
 const a=p.api.connect({clientId:'first',profile:firstProfile}),b=p.api.connect({clientId:'second',profile:secondProfile});
 await b.complete(messages(),{reasoning:'off',maxTokens:256,onReasoning:()=>assert.fail(),onResult:m=>assert(m.elapsedMs>=0)});
 const quick=JSON.parse(requests.at(-1).body);
 assert.equal(quick.enable_thinking,false);assert.equal(quick.max_tokens,256);assert.equal(quick.stream,false);
 assert(b.liveReasoning);
 firstProfile.output=512;
 assert.equal(a.context,32768);assert.equal(a.timeout,60000);
 assert(!a.liveReasoning);assert.equal(b.liveReasoning,true);
 assert(!('profiles' in p.preferences));assert(!('profiles' in p.persisted));
 await a.complete(messages());const first=JSON.parse(requests.at(-1).body);
 assert.equal(first.max_tokens,1024);assert.equal(first.model,model);assert.equal(first.temperature,0);assert.equal(first.enable_thinking,false);
 await b.complete(messages());const other=JSON.parse(requests.at(-1).body);
 assert.equal(other.max_tokens,2048);assert.equal(other.temperature,0.7);assert.equal(other.model,'other-model');
 assert.throws(()=>p.api.connect({profileId:'custom-gone'}),/profile object/);
 assert.equal(p.api.connect({clientId:'first',profile:firstProfile}).output,512);
});
test('local-only profiles cannot select a remote service or silently switch a managed model',()=>{
 const p=init({colibri:{endpoint:'https://example.com/v1',model}});
 assert.throws(()=>p.api.connect({profile:{id:'importer'},localOnly:true}),/loopback/);
 p.preferences.colibriLocal={managed:true};p.localServer={connection:()=>({model,endpoint,key})};
 assert.throws(()=>p.api.connect({profile:{id:'research',model:'wrong'}}),/Load it/);
});
(async()=>{server=http.createServer((req,res)=>{let body='';req.on('data',b=>body+=b);req.on('end',()=>{requests.push({method:req.method,url:req.url,auth:req.headers.authorization,body});const m=mode;const send=(obj,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(obj));};if(m==='slow')return;
 if(m==='chat-stream'||m==='stalled-stream'){
   res.writeHead(200,{'Content-Type':'text/event-stream'});
   const emit=delta=>res.write('data: '+JSON.stringify({choices:[{delta}]})+'\n\n');
   emit({reasoning_content:'private'});emit({content:'Silver '});
   if(m==='stalled-stream')return;
   emit({content:'Lantern'});
   res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');return;
 } if(m==='auth')return send({error:{message:'Invalid key '+key}},401);if(m==='queue')return send({error:{code:'queue_timeout',message:'Queue timeout'}},429);if(req.url==='/v1/models')return send(m==='empty'?{data:[]}:m==='badlist'?{models:[]}:{data:[{id:model},{id:model},{id:null}]});if(m==='badjson'){res.end('not-json');return;}const choice={finish_reason:m==='length'?'length':m==='tools'?'tool_calls':m==='filter'?'content_filter':'stop',message:{content:m==='reasoning'?null:m==='nonjson'?'READY':'{"accepted":[1]}',reasoning_content:'Private reasoning must not become answer content.'}};if(m==='tools')choice.message.tool_calls=[{id:'x'}];send({choices:[choice],usage:{prompt_tokens:20,completion_tokens:5,total_tokens:25}});});});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});endpoint='http://127.0.0.1:'+server.address().port+'/v1';let passed=0;try{for(const {name,fn} of tests){try{await fn();passed++;console.log('PASS '+name);}catch(e){console.error('FAIL '+name+'\n'+e.stack);process.exitCode=1;mode='ok';}}console.log(passed+'/'+tests.length+' provider checks passed');}finally{server.closeAllConnections();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
