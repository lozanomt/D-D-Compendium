'use strict';
// Optional integration coverage uses CATALOG_TEST_PYTHON and CATALOG_TEST_RUNTIME.
// All downloads are tiny fixtures served on loopback. Never contact a real model hub.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const http=require('node:http'),crypto=require('node:crypto'),os=require('node:os');
const buttons={},choices={};
class Setting {
  addOptions(options){this.options=Object.values(options);return this;}
  setName(n){this.name=n;return this;} setDesc(){return this;}
  addButton(fn){const b={setButtonText(n){buttons[n]=this;return this;},setDisabled(v){this.disabled=v;return this;},onClick(f){this.click=f;return this;}};fn(b);return this;}
  addText(fn){fn(this);return this;} addToggle(fn){fn(this);return this;}
  addDropdown(fn){choices[this.name]=this;fn(this);return this;}
  setPlaceholder(){return this;} setDisabled(v){this.disabled=v;return this;} setValue(v){this.value=v;return this;}
  addOption(k,v){(this.options??=[]).push(v);return this;} onChange(f){this.change=f;return this;}
}
const obs={Plugin:class{addSettingTab(){}},PluginSettingTab:class{},Setting,Notice:class{}};
const ctx={module:{},Buffer,URL,AbortController,setTimeout,clearTimeout,require:n=>n==='obsidian'?obs:require(n)};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'main.js'),'utf8')+'\nmodule.exports={Engine:module.exports,customEntry,managerCommand,runManager,modelList,localLaunch,localDefaults};',ctx);
const R=ctx.module.exports;
async function test(){
 assert.throws(()=>R.customEntry('bad','../owner','bad.gguf'));
 assert.throws(()=>R.customEntry('foo','x/y','../file.gguf'));
 assert.throws(()=>R.managerCommand({port:'8000 -x'},'stop'));
 assert.equal(R.customEntry('demo','x/y','model.gguf').id,'custom-demo');
 assert.deepEqual(Array.from(R.managerCommand({port:'8000'},'stop')),['stop','8000']);
 const engine=new R.Engine();engine.app={loadLocalStorage:()=>null,saveLocalStorage(){}};engine.onload();
 let started=0,stopped=0,confirmed=0;
 engine.localServer={status:'Stopped',start(){started++;this.run={controller:new AbortController()};engine.managerRefresh();},stop(){stopped++;this.run=null;engine.managerRefresh();}};
 engine.preferences.colibriLocal={managed:true,models:'',port:'8000',extraModels:[],customModels:[]};
 const root={empty(){},createEl(){return this;},createDiv(){return this;},ownerDocument:{defaultView:{confirm(){confirmed++;return false;}}}};
 const dispose=engine.api.renderColibriManager(root);
 assert(buttons['Load catalog']&&buttons['Add folder']&&buttons['Add to catalog']);
 await buttons['Stop external'].click();assert.equal(confirmed,1);assert.equal(engine.modelManager.job,null);
 await buttons.Start.click();assert.equal(started,1);assert.equal(buttons.Stop.disabled,false);buttons.Stop.click();assert.equal(stopped,1);
 dispose();assert.equal(engine.managerRefresh,null);
 engine.settings.app=engine.app;
 engine.settings.containerEl=root;
 engine.modelManager.entries=[{id:'demo',name:'Demo',gb:1,repo:'test/demo'}];
 for(const k of Object.keys(buttons))delete buttons[k];
 engine.settings.display();
 assert(buttons['Load catalog']&&buttons.Download&&buttons['Add folder']&&buttons['Add to catalog']);
 assert.equal(choices['Catalog model'].value,'demo');
 await buttons.Download.click();
 assert.equal(confirmed,2);assert.equal(engine.modelManager.job,null);
 engine.settings.hide();
 console.log('PASS AI Engine catalog, selection and download confirmation');
 console.log('PASS controls, confirmation, custom entries and shared server lifecycle');
 const runtime=process.env.CATALOG_TEST_RUNTIME,python=process.env.CATALOG_TEST_PYTHON;
 if(!runtime||!python)return;
 ctx.process=process;
 const tempBase=os.tmpdir();const dir=fs.mkdtempSync(path.join(tempBase,'colibri-manager-test-'));
 const p=engine.preferences.colibriLocal={managed:true,directory:runtime,python,models:dir,port:'8000',extraModels:[],customModels:[]};
 engine.colibriSetup={};
 const run=(op,item,controller=new AbortController())=>R.runManager(engine,op,item,controller.signal,()=>{});
 engine.settings.display();
 await buttons['Load catalog'].click();
 const entries=engine.modelManager.entries;
 assert(choices['Catalog model'].options.length>1,engine.modelManager.message);
 assert(entries.some(e=>e.id==='bonsai-9b'));assert(entries.every(e=>!e.id.startsWith('qwen-image')));
 const real=R.modelList({...p,models:path.join(os.homedir(),'colibri-models')});
 console.log('PASS runtime catalog',entries.length,'installed',real.map(f=>path.basename(f)));
 const payload=Buffer.from('{}\n'),digest=crypto.createHash('sha256').update(payload).digest('hex');
 const files=['config.json','tokenizer.json','model.bin'].map(name=>({path:name,type:'file',size:payload.length,lfs:{oid:digest,size:payload.length}}));
 let stall;
 const server=http.createServer((req,res)=>{
   if(stall){stall();return;}
   if(req.headers.authorization){res.writeHead(403);res.end();return;}
   if(req.url.startsWith('/api/models/'))res.end(JSON.stringify(files));
   else {res.setHeader('Content-Length',payload.length);res.end(payload);}
 });
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 process.env.HF_ENDPOINT='http://127.0.0.1:'+server.address().port;
 process.env.HF_HOME=dir;delete process.env.HF_TOKEN;delete process.env.HUGGING_FACE_HUB_TOKEN;
 process.env.NO_PROXY='127.0.0.1';
 const item=entries.find(e=>e.id==='qwen36-35b');
 try{
   const ctrl=new AbortController();
   stall=()=>ctrl.abort();
   await assert.rejects(run('download',item,ctrl),/Canceled/);
   assert.equal(R.modelList(p).length,0);
   stall=null;
   choices['Catalog model'].change(item.id);
   root.ownerDocument.defaultView.confirm=()=>true;
   await buttons.Download.click();
   assert(choices['Installed model'].options.includes(item.id),engine.modelManager.message);
   assert.equal(buttons.Installed.disabled,true);
   console.log('PASS cancellation and resume');
   // Restrict the stop-file test to a private temp directory and an unused ephemeral port.
   const listener=require('node:net').createServer();
   await new Promise(done=>listener.listen(0,'127.0.0.1',done));
   p.port=String(listener.address().port);
   process.env.TEMP=process.env.TMP=process.env.TMPDIR=dir;
   const request=path.join(dir,'coli-serve-'+p.port+'.stop');
   let received=false;
   const watch=setInterval(()=>{
     if(fs.existsSync(request)&&fs.statSync(request).size){
       fs.unlinkSync(request);received=true;listener.close();
     }
   },50);
   try{await run('stop');assert(received);console.log('PASS isolated cooperative stop and port release');}
   finally{clearInterval(watch);if(listener.listening)listener.close();}

   const folder=path.join(dir,item.id);assert(R.modelList(p).includes(folder));
   await assert.rejects(run('download',item),/already exists/);
   fs.writeFileSync(path.join(folder,'.obsidian-colibri-pending'),'test');
   assert.equal(R.modelList(p).length,0);
   console.log('PASS fixture download, completed folder protection and incomplete folder exclusion');
 }finally{
   server.close();server.closeAllConnections();
   if(path.dirname(dir)===tempBase&&path.basename(dir).startsWith('colibri-manager-test-'))fs.rmSync(dir,{recursive:true,force:true});
 }
}
test().catch(err=>{console.error(err);process.exitCode=1;});
