'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const buttons={},rows=[];
class Setting{
 constructor(){rows.push(this);}
 setName(n){this.name=n;return this;}
 setDesc(t){this.text=t;return this;}
 addButton(fn){fn({setButtonText(t){buttons[t]=this;return this;},setDisabled(v){this.disabled=v;return this;},onClick(fn){this.click=fn;return this;}});return this;}
}
const ctx={module:{},process,Buffer,URL,AbortController,setTimeout,clearTimeout,require:n=>n==='obsidian'?{Plugin:class{},PluginSettingTab:class{},Setting}:require(n)};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'main.js'),'utf8')+'\nmodule.exports={scanColibri,colibriListenerPorts,portControls,windowsListeners}',ctx);
const R=ctx.module.exports;
const servers=[],requests=[];
async function fixture(type){
 const server=http.createServer((req,res)=>{
  requests.push({type,url:req.url,authorization:req.headers.authorization});
  if(type==='slow')return;
  if(type!=='other')res.setHeader('Server','colibri Python/3.11.0');
  if(type==='restarting'){res.writeHead(503);res.end('{"status":"restarting"}');return;}
  if(req.url==='/health'){res.end('{"status":"ok"}');return;}
  if(type==='protected'){res.writeHead(401);res.end('{}');return;}
  res.end('{"data":[{"id":"sample-model"}]}');
 });
 servers.push(server);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return server.address().port;
}
(async()=>{
 const ports=R.colibriListenerPorts(' TCP 127.0.0.1:9034 0.0.0.0:0 LISTENING 42\n TCP 0.0.0.0:8999 0.0.0.0:0 LISTENING 97\n TCP 127.0.0.1:8010 0.0.0.0:0 LISTENING 102\n TCP 127.0.0.1:9876 127.0.0.1:1111 ESTABLISHED 42','42\r\n97');
 assert.deepEqual([...ports],[9034,8999]);
 const [open,auth,other,restart,slow]=await Promise.all(['open','protected','other','restarting','slow'].map(fixture));
 const plugin={preferences:{colibriLocal:{managed:true,port:String(open)},colibri:{endpoint:'http://127.0.0.1:'+auth+'/v1',model:'old'}},app:{saveLocalStorage(){}},session:{colibri:{key:'private'}},invalidate(){},localServer:{run:null},modelManager:{}};
 const signal=new AbortController().signal;
 const result=await R.scanColibri(plugin,signal,async()=>[other,restart,open]);
 assert.equal(result.found.find(s=>s.port===open).model,'sample-model');
 assert.match(result.found.find(s=>s.port===auth).status,/key required/);
 assert.equal(result.found.find(s=>s.port===restart).status,'Restarting');
 assert(!result.found.some(s=>s.port===other));assert(result.available&&result.available!==open);
 assert(requests.every(r=>!r.authorization));assert.equal(requests.filter(r=>r.type==='other').length,1);
 const controller=new AbortController();const pending=R.scanColibri(plugin,controller.signal,async()=>[slow]);setTimeout(()=>controller.abort(),25);
 await assert.rejects(pending,e=>e.name==='AbortError');
 plugin.localServer.run={ready:true,connection:{model:'managed'}};
 const managed=await R.scanColibri(plugin,signal,async()=>{throw Error('blocked');});
 assert(managed.limited&&managed.found.find(s=>s.port===open).managed&&!managed.available);
 plugin.localServer.run=null;
 ctx.testPorts=[open];vm.runInContext('windowsListeners=async()=>testPorts',ctx);
 const root={empty(){},createDiv(){return this;}};
 R.portControls(plugin,root,()=>{});
 await buttons['Scan ports'].click();
 assert.equal(plugin.session.colibri.key,'private');assert(plugin.preferences.colibriLocal.managed);
 buttons['Use free port'].click();assert.notEqual(plugin.preferences.colibriLocal.port,String(open));
 assert(rows.some(r=>r.text?.includes('sample-model')));
 console.log('PASS listener filtering, identity, key protection, restart, cancellation, available port, fallback and settings');
})().finally(()=>{for(const server of servers){server.closeAllConnections();server.close();}}).catch(e=>{console.error(e);process.exitCode=1;});
