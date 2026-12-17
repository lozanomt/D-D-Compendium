'use strict';
const {Plugin,PluginSettingTab,Setting,Notice}=require('obsidian');
const STORE='ai-engine';
const LEGACY='vault-research-chat';

const COLIBRI_GUARD="\"\"\"Windows-only Colibri supervisor. Compiled into main.js by build.cjs.\"\"\"\nimport ctypes as C\nimport os\nimport pathlib\nimport subprocess\nimport sys\nimport tempfile\nimport threading\nfrom ctypes import wintypes as W\n\n# Own the job handle in this process alone. Joining before Popen also covers a\n# crash between creation of the gateway and initialization of the stop watcher.\nclass Limits(C.Structure):\n    _fields_ = [\n        (\"process_time\", C.c_int64), (\"job_time\", C.c_int64),\n        (\"flags\", W.DWORD), (\"minimum\", C.c_size_t), (\"maximum\", C.c_size_t),\n        (\"active\", W.DWORD), (\"affinity\", C.c_size_t),\n        (\"priority\", W.DWORD), (\"scheduling\", W.DWORD),\n        (\"io\", C.c_uint64 * 6), (\"memory\", C.c_size_t * 4)\n    ]\n\nkernel = C.WinDLL(\"kernel32\", use_last_error=True)\nkernel.CreateJobObjectW.restype = W.HANDLE\nkernel.SetInformationJobObject.argtypes = [W.HANDLE, C.c_int, C.c_void_p, W.DWORD]\nkernel.AssignProcessToJobObject.argtypes = [W.HANDLE, W.HANDLE]\njob = kernel.CreateJobObjectW(None, None)\nlimits = Limits(flags=0x2000)  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE\nif not job or not kernel.SetInformationJobObject(job, 9, C.byref(limits), C.sizeof(limits)):\n    raise C.WinError(C.get_last_error())\nif not kernel.AssignProcessToJobObject(job, W.HANDLE(-1)):\n    raise C.WinError(C.get_last_error())\n\n# Stop requests are private to this job, even if a port is reused later.\nport = int(sys.argv[sys.argv.index(\"--port\") + 1])\nclosed = threading.Event()\n\ndef watch_pipe():\n    try:\n        os.read(0, 1)  # Stop byte, unload, or EOF when Obsidian exits.\n    finally:\n        closed.set()\n\nthreading.Thread(target=watch_pipe, daemon=True).start()\nwith tempfile.TemporaryDirectory(prefix=\"ai-engine-\", ignore_cleanup_errors=True) as tmp:\n    env = dict(os.environ, TEMP=tmp, TMP=tmp, TMPDIR=tmp)\n    child = subprocess.Popen([sys.executable, *sys.argv[1:]], stdin=subprocess.DEVNULL,\n                             env=env, creationflags=subprocess.CREATE_NO_WINDOW)\n    while child.poll() is None:\n        if closed.wait(0.2):\n            pathlib.Path(tmp, f\"coli-serve-{port}.stop\").touch()\n            try:\n                child.wait(timeout=5)\n            except subprocess.TimeoutExpired:\n                # Exiting releases the job, including any stuck engine children.\n                os._exit(0)\n            break\n    sys.exit(child.returncode)\n";
function azureConfig(endpoint, model, key) {
  const url = new URL(endpoint);
  if (url.username || url.password || url.search || url.hash ||
      url.protocol !== "https:") throw Error("Use an Azure HTTPS resource URL without credentials, query or fragment.");
  if (!model.trim() || !key.trim()) throw Error("Enter the Azure deployment name and API key.");
  let base = url.pathname.replace(/\/+$/, "");
  if (!base) base = "/openai/v1";
  if (base !== "/openai/v1") throw Error("Use your Azure resource URL or its /openai/v1 base.");
  url.pathname = base + "/chat/completions";
  const headers = {"Content-Type":"application/json","api-key":key.trim()};
  return {url, headers, model: model.trim()};
}

// Local lifecycle controls and external servers share this inference adapter.
const COLIBRI_BASE='http://127.0.0.1:8000/v1';
const COLIBRI_CONTEXTS=[8192,16384,32768,65536,131072];
const COLIBRI_OUTPUTS=[512,1024,2048];
const COLIBRI_TIMEOUTS=[120,300,600,900];
function colibriProfile(saved={}) {
  return {liveReasoning:saved.liveReasoning!==false,endpoint:typeof saved.endpoint==='string'?saved.endpoint:COLIBRI_BASE,
    model:typeof saved.model==='string'?saved.model:'',
    context:COLIBRI_CONTEXTS.includes(saved.context)?saved.context:16384,
    output:COLIBRI_OUTPUTS.includes(saved.output)?saved.output:2048,
    timeout:COLIBRI_TIMEOUTS.includes(saved.timeout)?saved.timeout:300};
}
function colibriBase(endpoint) {
  let url;try{url=new URL(endpoint.trim());}catch{throw Error('Enter the Colibri server URL, for example '+COLIBRI_BASE+'.');}
  if(url.username||url.password||url.search||url.hash||!['http:','https:'].includes(url.protocol))throw Error('Use a Colibri HTTP(S) URL without credentials, query, or fragment.');
  if(url.protocol==='http:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('Remote Colibri endpoints require HTTPS. Use loopback HTTP for local inference.');
  if(!['','/v1'].includes(url.pathname.replace(/\/+$/,'')))throw Error('Use the server root or its /v1 API base.');
  url.pathname='/v1/';return url;
}
function colibriConfig(profile,key='') {
  const base=colibriBase(profile.endpoint), p=colibriProfile(profile);
  if(!p.model.trim())throw Error('Discover or enter the served Colibri model ID first.');
  const headers={'Content-Type':'application/json'};
  if(key.trim())headers.Authorization='Bearer '+key.trim();
  return {url:new URL('chat/completions',base),headers,model:p.model.trim(),colibri:true,context:p.context,output:p.output,timeout:p.timeout*1000};
}
async function colibriModels(endpoint,key='',signal) {
  const headers={'Content-Type':'application/json'};if(key.trim())headers.Authorization='Bearer '+key.trim();
  const data=await requestJSON(new URL('models',colibriBase(endpoint)),headers,undefined,signal,15000);
  if(!Array.isArray(data?.data))throw Error('The server did not return an OpenAI-compatible model inventory.');
  const ids=[...new Set(data.data.map(m=>m?.id).filter(id=>typeof id==='string'&&id.trim()&&id.length<=512&&!/[\x00-\x1f]/.test(id)))];
  if(!ids.length)throw Error('No served models were reported. Load a language model in Colibri first.');
  return ids;
}
async function testColibri(profile,key,signal) {
  const ids=await colibriModels(profile.endpoint,key,signal);
  const config=colibriConfig(profile,key);
  if(!ids.includes(config.model))throw Error('The selected model ID is not advertised by this server. Discover served models again.');
  const result=await complete({...config,probe:true,output:64},[{role:'system',content:'Return exactly the JSON object {"accepted":[1]}. Do not include any other text.'},{role:'user',content:JSON.stringify({test:true})}],signal);
  let parsed;try{parsed=JSON.parse(result);}catch{throw Error('The model responded, but did not return valid JSON for the structured-output test.');}
  if(!parsed||Object.keys(parsed).length!==1||!Array.isArray(parsed.accepted)||parsed.accepted.length!==1||parsed.accepted[0]!==1)throw Error('The model responded, but did not pass the structured-output test.');
  return true;
}

function providerError(status, raw, headers={}) {
  let code='',message='';
  try {const e=JSON.parse(raw);code=String(e.error?.code||e.code||'');message=String(e.error?.message||(typeof e.error==='string'?e.error:e.message)||'');} catch {}
  for(const value of Object.values(headers)) if(typeof value==='string'&&value.length>3 && value!=='application/json'){
    for(const secret of [value,value.replace(/^Bearer\s+/i,'')]) if(secret.length>3){message=message.split(secret).join('[redacted]');code=code.split(secret).join('[redacted]');}
  }
  const clean=s=>s.replace(/Bearer\s+[^\s,;]+/gi,'Bearer [redacted]').replace(/(?:api[_ -]?key|token)\s*[:=]\s*[^\s,;]+/gi,'credential=[redacted]').replace(/[\r\n\x00-\x1f]/g,' ').slice(0,600);
  return Error('Provider returned HTTP '+status+(code?' ('+clean(code)+')':'')+(message?': '+clean(message):'. No structured error details returned.') );
}
function requestJSON(url, headers, payload, signal, timeout=10000,onReasoning,payloadTiming,onContent) {
  const transport=require(url.protocol==='https:'?'node:https':'node:http');
  return new Promise((resolve,reject)=>{
    const request=transport.request(url,{method:payload===undefined?'GET':'POST',headers,signal},response=>{
      let size=0;const chunks=[];
      const streaming=(onContent||onReasoning)&&response.statusCode===200&&/^text\/event-stream\b/i.test(response.headers['content-type']||'');
      const events=streaming?colibriEvents(onReasoning,()=>{if(payloadTiming)payloadTiming.firstTokenMs??=Date.now()-payloadTiming.start;},onContent):null;
      if(events)response.setEncoding('utf8');
      response.on('error',reject);
      response.on('aborted',()=>reject(Error('Provider response was interrupted.')));
      let failed=false;
      response.on('data',chunk=>{
        if(failed)return;
        try{
          size+=Buffer.byteLength(chunk);
          if(size>(events?8000000:2000000))throw Error('Provider response exceeded the size limit.');
          if(events)events.feed(chunk);else chunks.push(chunk);
        }catch(e){failed=true;reject(e);request.destroy();}
      });
      response.on('end',()=>{
        if(failed)return;
        if(events){
          try{resolve(events.end());}catch(e){reject(e);}
          return;
        }
        const raw=Buffer.concat(chunks).toString();
        if(response.statusCode!==200)return reject(providerError(response.statusCode,raw,headers));
        try{resolve(JSON.parse(raw));}catch{reject(Error('Provider returned invalid JSON.'));}
      });
    });
    request.on('error',reject);
    const timer=setTimeout(()=>{const error=Error('Provider timed out.');reject(error);request.destroy(error);},timeout);
    request.on('close',()=>clearTimeout(timer));
    request.end(payload===undefined?undefined:JSON.stringify(payload));
  });
}
function estimateTokens(messages){return Math.ceil(Buffer.byteLength(JSON.stringify(messages),'utf8')/2.5)+messages.length*12+256;}

function inferenceMetrics(data,timing){
  const elapsedMs=Date.now()-timing.start, result={elapsedMs};
  if(timing.firstTokenMs!=null)result.firstTokenMs=timing.firstTokenMs;
  const count=data?.usage?.completion_tokens;
  if(Number.isSafeInteger(count)&&count>0&&elapsedMs>0)result.endToEndTokensPerSecond=Number((count*1000/elapsedMs).toFixed(2));
  for(const field of ['prompt_ms','predicted_ms','predicted_per_second']){
    const n=data?.timings?.[field];
    if(Number.isFinite(n)&&n>=0)result[field]=n;
  }
  return result;
}
async function complete(config, messages, signal) {
  const timing={start:Date.now()};
  if(config.colibri){
    signal?.throwIfAborted();
    const wireMessages=messages;
    if(estimateTokens(wireMessages)>config.context-2048)throw Error('Colibri prompt exceeds the configured context budget. Narrow the question or increase the context on both server and plugin.');
    const payload={model:config.model,messages:wireMessages,stream:false,max_tokens:config.output,temperature:config.temperature??0};
    const stream=!config.probe&&(typeof config.onReasoning==='function'||typeof config.onContent==='function');
    if(stream)Object.assign(payload,{stream:true,stream_options:{include_usage:true},enable_thinking:!!config.onReasoning});
    if(config.probe||config.reasoning==='off')payload.enable_thinking=false;
    if(Buffer.byteLength(JSON.stringify(payload),'utf8')>4*1024*1024)throw Error('Colibri request exceeds its 4 MiB body limit.');
    const data=await requestJSON(config.url,config.headers,payload,signal,config.timeout,stream?config.onReasoning:undefined,timing,stream?config.onContent:undefined);
    signal?.throwIfAborted();
    const choice=data?.choices?.[0],usage={};
    if(stream&&config.onReasoning&&typeof choice?.message?.reasoning_content==='string')config.onReasoning(choice.message.reasoning_content);
    for(const k of ['prompt_tokens','completion_tokens','total_tokens'])if(Number.isSafeInteger(data?.usage?.[k])&&data.usage[k]>=0)usage[k]=data.usage[k];
    const finish=['stop','length','tool_calls','content_filter'].includes(choice?.finish_reason)?choice.finish_reason:'unknown';
    config.onResult?.({...inferenceMetrics(data,timing),finishReason:finish,usage,structuredOutput:config.structured?'prompt-json':'text'});
    if(config.probe&&finish==='length')throw Error('Server connected, but the model exceeded the short JSON test limit.');
    if(finish==='length')throw Error('Colibri reached the generation/context limit. No truncated completion was accepted. Increase the server context or narrow the question.');
    if(choice?.message?.tool_calls?.length||finish==='tool_calls')throw Error('Unexpected native tool call from Colibri. Only text completions are supported.');
    const answer=choice?.message?.content;
    if(typeof answer!=='string'||!answer.trim())throw Error('Colibri returned no readable answer content. Reasoning-only output is not an answer.');
    if(finish==='content_filter')throw Error('Colibri did not complete the response.');
    return answer.trim();
  }
  const payload={model:config.model,messages,stream:false};
  if(config.context&&estimateTokens(messages)>config.context-(config.output||2048))throw Error('Prompt exceeds the profile context budget.');
  if(config.temperature!=null)payload.temperature=config.temperature;
  if(config.output)payload.max_tokens=config.output;
  const data=await requestJSON(config.url,config.headers,payload,signal,config.timeout||120000);
  config.onResult?.(inferenceMetrics(data,timing));
  const answer=data.choices?.[0]?.message?.content;
  if(typeof answer!=='string'||!answer.trim())throw Error('The provider returned no readable chat completion.');
  return answer.trim();
}

// Colibri returns OpenAI-style server-sent events. Only final-channel text
// goes to the requesting client. Reasoning goes directly to the current view.
function colibriEvents(onReasoning,onToken,onContent) {
  let pending='',lines=[],content='',finish=null,usage,timings,done=false;
  function dispatch(){
    if(!lines.length)return;
    const data=lines.join('\n');
    lines=[];
    if(done)throw Error('Unexpected data after the end of the Colibri stream.');
    if(data.trim()==='[DONE]'){done=true;return;}
    let event;
    try{event=JSON.parse(data);}catch{throw Error('Invalid JSON in the Colibri stream.');}
    if(event?.error||!Array.isArray(event?.choices))throw Error('Colibri interrupted generation.');
    if(event.usage)usage=event.usage;
    if(event.timings)timings=event.timings;
    for(const choice of event.choices){
      if(choice.index!=null&&choice.index!==0)continue;
      const delta=choice.delta||{};
      if(delta.tool_calls?.length||delta.function_call||choice.finish_reason==='tool_calls')
        throw Error('Unexpected native tool call from Colibri.');
      if(finish!=null)throw Error('Unexpected completion after the final Colibri event.');
      if(delta.reasoning_content||delta.content)onToken?.();
      if(typeof delta.reasoning_content==='string'&&delta.reasoning_content)onReasoning?.(delta.reasoning_content);
      if(typeof delta.content==='string'){content+=delta.content;if(delta.content)onContent?.(delta.content);}
      if(choice.finish_reason!=null)finish=choice.finish_reason;
    }
  }
  function feed(chunk){
    pending+=chunk;
    let nl;
    while((nl=pending.indexOf('\n'))>=0){
      const line=pending.slice(0,nl).replace(/\r$/,'');
      pending=pending.slice(nl+1);
      if(!line)dispatch();
      else if(line.startsWith('data:'))lines.push(line.slice(5).replace(/^ /,''));
    }
  }
  return {feed,end(){
    feed('\n\n');
    if(!done||!['stop','length','content_filter'].includes(finish))
      throw Error('Incomplete Colibri stream. No partial answer was accepted.');
    return {choices:[{message:{content},finish_reason:finish}],usage,timings};
  }};
}

function localDefaults(saved={}) {
  const path=require('node:path'),fs=require('node:fs');
  const data=process.env.LOCALAPPDATA||require('node:os').homedir();
  const standard=path.join(data,'colibri');
  const packages=path.join(data,'Packages');
  // Store Python virtualizes LocalAppData. setup.json still contains the
  // logical paths, which the Electron process cannot resolve directly.
  let stores=[];
  try{
    stores=fs.readdirSync(packages,{withFileTypes:true})
      .filter(d=>d.isDirectory()&&/^PythonSoftwareFoundation\.Python\.\d+\.\d+_[a-z0-9]+$/i.test(d.name))
      .map(d=>path.join(packages,d.name,'LocalCache','Local','colibri'));
  }catch{}
  const homes=process.env.COLI_SETUP_HOME?[process.env.COLI_SETUP_HOME]:[standard,...stores];
  const setups=[];
  for(const candidate of homes){
    try{
      const file=path.join(candidate,'setup.json');
      const cfg=JSON.parse(fs.readFileSync(file,'utf8'));
      const mapPath=value=>{
        if(typeof value!=='string')return value;
        const rel=path.relative(standard,value);
        return !path.isAbsolute(rel)&&!rel.startsWith('..')?path.join(candidate,rel):value;
      };
      for(const k of ['launcher','engine','model_dir'])cfg[k]=mapPath(cfg[k]);
      if(cfg.env?.COLI_VK_SHADERS)cfg.env.COLI_VK_SHADERS=mapPath(cfg.env.COLI_VK_SHADERS);
      delete cfg.storePython;
      if(stores.includes(candidate)){
        const pkg=path.relative(packages,candidate).split(path.sep)[0];
        cfg.storePython=path.join(data,'Microsoft','WindowsApps',pkg,'python.exe');
      }
      setups.push({home:candidate,setup:cfg,valid:!!cfg.launcher&&fs.existsSync(cfg.launcher)&&fs.existsSync(cfg.engine||''),mtime:fs.statSync(file).mtimeMs});
    }catch{}
  }
  setups.sort((a,b)=>Number(b.valid)-Number(a.valid)||b.mtime-a.mtime);
  const {home,setup}=setups[0]||{home:homes[0],setup:{}};
  const local=p=>typeof p==='string'&&/^[a-z]:[\\/]/i.test(p);
  const configured=local(setup.model_dir)?setup.model_dir:'';
  const runtimes=path.join(home,'runtime');
  let releases=[];
  try{
    releases=fs.readdirSync(runtimes,{withFileTypes:true}).filter(d=>d.isDirectory()&&d.name.startsWith('colibri-')&&!d.name.endsWith('.partial'))
      .map(d=>path.join(runtimes,d.name,'coli')).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));
  }catch{}
  const runtime=[setup.launcher,...releases,path.join(runtimes,'coli')]
    .find(p=>local(p)&&path.basename(p)==='coli'&&fs.existsSync(p));
  const text=k=>typeof saved[k]==='string'?saved[k]:'';
  let directory=text('directory');
  // Repair the old source-only default without replacing a working custom build.
  if(runtime&&setups[0]?.valid&&directory){
    const folder=path.resolve(directory);
    const source=/[\\/]colibri-main(?:[\\/]c)?$/i.test(folder);
    const logical=path.join(standard,path.relative(home,runtime));
    const missing=![folder,path.join(folder,'c')].some(dir=>fs.existsSync(path.join(dir,path.basename(setup.engine))));
    if(missing&&(source||path.dirname(logical).toLowerCase()===folder.toLowerCase()))directory=path.dirname(runtime);
  }
  const prefs={
    managed:saved.managed===true,
    extraModels:Array.isArray(saved.extraModels)?saved.extraModels.filter(path=>typeof path==='string'):[],
    customModels:(Array.isArray(saved.customModels)?saved.customModels:[]).flatMap(m=>{try{return [customEntry(m.id.slice(7),m.repo,m.file)];}catch{return [];}}),
    directory:directory||(runtime?path.dirname(runtime):''),
    models:text('models')||(configured?path.dirname(configured):path.join(require('node:os').homedir(),'colibri-models')),
    selected:text('selected')||configured,
    python:text('python'),
    port:text('port')||String(setup.port||8000)
  };
  return {prefs,setup};
}
function installedModels(root) {
  const fs=require('node:fs'),path=require('node:path');
  if(!/^[a-z]:[\\/]/i.test(root))throw Error('Enter an absolute local models folder.');
  const model=p=>!fs.existsSync(path.join(p,'.obsidian-colibri-pending'))&&fs.existsSync(path.join(p,'config.json'))&&
    ['tokenizer.json','tokenizer-compat/tokenizer.json'].some(f=>fs.existsSync(path.join(p,f)));
  if(model(root))return [root];
  return fs.readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory())
    .map(d=>path.join(root,d.name)).filter(model).sort();
}
function localLaunch(p,setup) {
  const path=require('node:path'),fs=require('node:fs');
  if(!/^[a-z]:[\\/]/i.test(p.directory))throw Error('Select a trusted local Colibri folder.');
  const launcher=[path.join(p.directory,'coli'),path.join(p.directory,'c','coli')]
    .find(f=>fs.statSync(f,{throwIfNoEntry:false})?.isFile());
  if(!launcher)throw Error('Cannot find coli or c\\coli. Check the Colibri folder.');
  if(!modelList(p).includes(p.selected))throw Error('Refresh and select an installed model.');
  if(!/^\d+$/.test(p.port)||+p.port<1024||+p.port>65535)throw Error('Choose a port from 1024 to 65535.');
  const port=Number(p.port), model=path.basename(p.selected).replace(/[^a-zA-Z0-9._-]/g,'_');
  const args=[launcher,'serve','--model',p.selected,'--model-id',model,'--host','127.0.0.1','--port',String(port)];
  const env={...process.env};
  delete env.COLI_ENGINE;
  if(setup.launcher && path.resolve(setup.launcher).toLowerCase()===launcher.toLowerCase()){
    for(const name of ['COLI_VULKAN','COLI_VK_SHADERS','VK_ICD_FILENAMES','VK_DRIVER_FILES','COLI_NO_OMP_TUNE','OMP_NUM_THREADS']){
      if(typeof setup.env?.[name]==='string')env[name]=setup.env[name];
    }
    if(setup.backend==='cuda')args.push('--gpu','auto');
    if(setup.args?.includes('--auto-tier'))args.push('--auto-tier');
    if(setup.model_dir===p.selected&&Number.isSafeInteger(setup.ctx)&&setup.ctx>0)args.push('--ctx',String(setup.ctx));
  }
  const key=require('node:crypto').randomBytes(32).toString('hex');
  env.COLI_API_KEY=key;
  return {env,port,args,model,key,endpoint:'http://127.0.0.1:'+port+'/v1',cwd:path.dirname(launcher)};
}
async function findPython(custom,signal,storePython) {
  const path=require('node:path'),fs=require('node:fs'),{execFile}=require('node:child_process');
  if(custom&&(!/^[a-z]:[\\/]/i.test(custom)||!/^python(?:3(?:\.\d+)?)?\.exe$/i.test(path.basename(custom))))
    throw Error('Enter the full local path to python.exe or clear it for automatic detection.');
  const candidates=custom?[custom]:[
    ...(storePython?[storePython]:[]),
    path.join(process.env.SystemRoot||'C:\\Windows','py.exe'),
    ...['314','313','312','311','310'].map(v=>path.join(process.env.LOCALAPPDATA||'','Programs','Python','Python'+v,'python.exe')),
    ...String(process.env.PATH||'').split(';').filter(d=>/^[a-z]:[\\/]/i.test(d)).map(d=>path.join(d,'python.exe'))
  ];
  for(const exe of new Set(candidates)){
    signal.throwIfAborted();
    if(exe!==storePython&&!fs.existsSync(exe))continue;
    const prefix=path.basename(exe).toLowerCase()==='py.exe'?['-3']:[];
    const ok=await new Promise(resolve=>execFile(exe,[...prefix,'-I','-c','import sys, ctypes; sys.exit(sys.version_info < (3,10))'],
      {windowsHide:true,timeout:5000,signal},err=>resolve(!err)));
    if(ok)return {exe,prefix};
  }
  throw Error('Python 3.10+ was not found. Set the Python executable used by Colibri.');
}
function freePort(port) {
  return new Promise((resolve,reject)=>{
    const s=require('node:net').createServer();
    s.once('error',()=>reject(Error('Port '+port+' is unavailable. Use the existing server in external mode or choose another port.')));
    s.listen({host:'127.0.0.1',port,exclusive:true},()=>s.close(resolve));
  });
}
// Enumerate local listeners instead of sweeping a port range. Only probe loopback.
function colibriListenerPorts(table,pids){
  const owners=new Set(pids.trim().split(/\s+/));
  const ports=new Set();
  for(const line of table.split(/\r?\n/)){
    const match=/^\s*TCP\s+(?:127\.0\.0\.1|0\.0\.0\.0):(\d+)\s+0\.0\.0\.0:0\s+\S+\s+(\d+)\s*$/i.exec(line);
    if(match&&owners.has(match[2]))ports.add(+match[1]);
  }
  return [...ports];
}
async function windowsListeners(signal){
  const base=require('node:path').join(process.env.SystemRoot||'C:\\Windows','System32');
  const run=(file,args)=>new Promise((resolve,reject)=>{
    require('node:child_process').execFile(require('node:path').join(base,file),args,
      {windowsHide:true,timeout:5000,maxBuffer:8*1024*1024,signal},(err,out)=>err?reject(err):resolve(out));
  });
  const [pids,table]=await Promise.all([
    run('WindowsPowerShell\\v1.0\\powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',
      "Get-Process -Name 'python*','coli','colibri*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }; exit 0"]),
    run('netstat.exe',['-ano','-p','tcp'])
  ]);
  return colibriListenerPorts(table,pids);
}
function colibriProbe(port,path,signal){
  return new Promise(resolve=>{
    const request=require('node:http').get({hostname:'127.0.0.1',port,path,agent:false,signal},res=>{
      const status=res.statusCode;
      if(!/^colibri(?:[ /]|$)/i.test(res.headers.server||'')){res.destroy();resolve(null);return;}
      let body='';
      res.setEncoding('utf8');
      res.on('error',()=>resolve(null));
      res.on('aborted',()=>resolve(null));
      res.on('data',chunk=>{body+=chunk;if(body.length>131072){res.destroy();resolve(null);}});
      res.on('end',()=>{let data;try{data=JSON.parse(body);}catch{}resolve({status,data});});
    });
    const timer=setTimeout(()=>{request.destroy();resolve(null);},1200);
    request.on('error',()=>resolve(null));
    request.on('close',()=>clearTimeout(timer));
  });
}
async function inspectColibriPort(port,signal){
  if(!Number.isInteger(port)||port<1||port>65535)return null;
  const health=await colibriProbe(port,'/health',signal);
  if(!health)return null;
  if(health.status===503)return {port,status:health.data?.status==='restarting'?'Restarting':'Engine unavailable'};
  const protectedStatus=s=>s===401||s===403;
  if(protectedStatus(health.status))return {port,status:'API key required'};
  if(health.status!==200||health.data?.status!=='ok')return null;
  const models=await colibriProbe(port,'/v1/models',signal);
  if(protectedStatus(models?.status))return {port,status:'Ready · API key required'};
  const id=models?.status===200&&models.data?.data?.[0]?.id;
  const model=typeof id==='string'&&id.length<=512&&!/[\x00-\x1f]/.test(id)?id:'';
  return {port,status:'Ready',model};
}
async function scanColibri(plugin,signal,listeners=windowsListeners){
  const p=plugin.preferences.colibriLocal,run=plugin.localServer.run;
  const ports=new Set([8000,+p.port]);
  try{
    const url=colibriBase(plugin.preferences.colibri.endpoint);
    if(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname))ports.add(Number(url.port||80));
  }catch{}
  let limited=false;
  try{for(const n of await listeners(signal))ports.add(n);}catch{limited=true;}
  signal.throwIfAborted();
  const found=[],queue=[...ports];
  await Promise.all(Array.from({length:6},async()=>{
    while(queue.length){
      signal.throwIfAborted();
      const port=queue.shift();
      if(run&&port===+p.port){
        found.push({port,status:run.ready?'Ready · managed by Obsidian':plugin.localServer.status,model:run.connection?.model,managed:true});
      }else{
        const result=await inspectColibriPort(port,signal);
        if(result)found.push(result);
      }
    }
  }));
  signal.throwIfAborted();
  let available;
  if(!run){
    const start=/^\d+$/.test(p.port)&&+p.port>=1024&&+p.port<=65535?+p.port:8000;
    for(const port of new Set([start,...Array.from({length:32},(_,i)=>8000+i)])){
      signal.throwIfAborted();
      try{await freePort(port);available=port;break;}catch{}
    }
  }
  return {found:found.sort((a,b)=>a.port-b.port),available,limited};
}
function portControls(plugin,root,redraw){
  const p=plugin.preferences.colibriLocal;
  const line=new Setting(root).setName('Local Colibri servers').setDesc('Scan this computer for Colibri API ports. No keys or notes are sent.');
  const results=root.createDiv();
  line.addButton(button=>button.setButtonText('Scan ports').onClick(async()=>{
    plugin.portScan?.abort();
    const ctrl=plugin.portScan=new AbortController();
    results.empty();button.setDisabled(true);line.setDesc('Checking local ports…');
    try{
      const {found,available,limited}=await scanColibri(plugin,ctrl.signal);
      if(ctrl.signal.aborted||plugin.disposed||results.isConnected===false)return;
      line.setDesc((found.length?'Colibri servers found: '+found.length+'.':'No local Colibri servers identified.')+
        (limited?' Windows listener discovery failed. Only configured ports and 8000 were checked.':''));
      const locked=()=>!!plugin.localServer.run||!!plugin.modelManager.job;
      for(const server of found){
        const row=new Setting(results).setName('Port '+server.port).setDesc([server.status,server.model].filter(Boolean).join(' · '));
        if(!server.managed&&server.status.startsWith('Ready'))row.addButton(b=>b.setButtonText('Use external').setDisabled(locked()).onClick(()=>{
          if(locked())return;
          const profile=plugin.preferences.colibri,endpoint='http://127.0.0.1:'+server.port+'/v1';
          if(profile.endpoint!==endpoint){plugin.session.colibri.key='';profile.model='';}
          profile.endpoint=endpoint;if(server.model)profile.model=server.model;
          p.managed=false;plugin.invalidate('colibri');plugin.app.saveLocalStorage(STORE,plugin.preferences);redraw();
        }));
      }
      if(available&&p.managed){
        const row=new Setting(results).setName('Available port '+available).setDesc(+p.port===available?'Already selected for the next start.':'Available for an Obsidian-managed server.');
        if(+p.port!==available)row.addButton(b=>b.setButtonText('Use free port').setDisabled(locked()).onClick(()=>{
          if(locked())return;
          p.port=String(available);plugin.app.saveLocalStorage(STORE,plugin.preferences);redraw();
        }));
      }
    }catch(e){if(!ctrl.signal.aborted)line.setDesc('Port scan failed. '+e.message);}
    finally{if(plugin.portScan===ctrl)plugin.portScan=null;button.setDisabled(false);}
  }));
}
class LocalColibri {
  constructor(notify){this.notify=notify;this.status='Stopped';this.run=null;}
  update(text){this.status=text;this.notify(text);}
  async start(p,setup){
    if(this.run)return;
    const run=this.run={controller:new AbortController(),ready:false};
    const signal=run.controller.signal;
    this.update('Starting Colibri…');
    try{
      const spec=localLaunch(p,setup);
      await freePort(spec.port);
      signal.throwIfAborted();
      this.update("Checking Python for "+spec.model+"...");
      const {exe,prefix}=await findPython(p.python,signal,setup.storePython);
      signal.throwIfAborted();
      await freePort(spec.port);
      signal.throwIfAborted();
      this.update('Loading '+spec.model+' at '+spec.endpoint+' (background process)...');
      const child=run.child=require('node:child_process').spawn(exe,[...prefix,'-I','-c',COLIBRI_GUARD,...spec.args],
        {cwd:spec.cwd,env:spec.env,windowsHide:true,shell:false,stdio:['pipe','ignore','pipe']});
      run.connection={model:spec.model,key:spec.key,endpoint:spec.endpoint};
      let detail='';
      child.stdin.on('error',()=>{});
      child.stderr.on('data',chunk=>{detail=(detail+chunk.toString()).slice(-3000);});
      child.once('error',err=>{detail=err.message;});
      child.once('close',(code,termination)=>{
        if(this.run!==run)return;
        run.controller.abort();
        this.run=null;
        const reason=detail.split(spec.key).join('[redacted]').replace(/\x1b\[[0-9;]*m/g,'').trim().split(/\r?\n/).slice(-3).join(' ').slice(-480);
        const advice=/engine is not built/i.test(reason)?' Select the installed Colibri runtime folder containing the engine .exe.':'';
        this.update(run.result||('Colibri exited ('+(termination||code)+'). '+(reason||'Check the engine and model folder.')+advice));
      });
      const until=Date.now()+300000;
      while(!signal.aborted&&Date.now()<until){
        try{
          const ids=await colibriModels(spec.endpoint,spec.key,signal);
          if(!ids.includes(spec.model))throw Error('Unexpected model ID.');
          if(signal.aborted)return;
          run.ready=true;
          this.update('Ready · '+spec.model+' · '+spec.endpoint);
          return;
        }catch(e){
          if(signal.aborted)return;
          if(!['ECONNREFUSED','ECONNRESET','EPIPE'].includes(e.code)&&!/HTTP 503|timed out/.test(e.message))throw e;
        }
        await new Promise(resolve=>setTimeout(resolve,600));
      }
      if(!signal.aborted)throw Error('Colibri did not become ready in five minutes.');
    }catch(e){
      if(this.run!==run||signal.aborted)return;
      this.stop('Start failed. '+e.message);
    }
  }
  stop(result='Stopped'){
    const run=this.run;
    if(!run||run.controller.signal.aborted)return;
    run.result=result;
    run.ready=false;
    run.controller.abort();
    if(!run.child){this.run=null;this.update(result);return;}
    run.child.stdin.end('x');
    this.update('Stopping Colibri…');
  }
  connection(){
    if(!this.run?.ready)throw Error('Start the local Colibri server in D&D Compendium — AI Engine settings first.');
    const {model,endpoint,key}=this.run.connection;
    return {model,endpoint,key};
  }
}

const CATALOG_HELPER="import sys, os, json, time, tempfile, re\nfrom pathlib import Path\nsys.stdout.reconfigure(encoding=\"utf-8\")\nsys.stderr.reconfigure(encoding=\"utf-8\")\ndef main():\n    runtime, operation = sys.argv[1:3]\n    if operation == \"stop\":\n        port = int(sys.argv[3])\n        if not 1024 <= port <= 65535:\n            raise ValueError(\"Invalid local port\")\n        # Same cooperative stop protocol as coli serve. Never terminate a PID.\n        request = Path(tempfile.gettempdir()) / (\"coli-serve-%s.stop\" % port)\n        token = str(os.getpid()) + \"\\n\"\n        with request.open(\"x\") as f:\n            f.write(token)\n        for _ in range(50):\n            time.sleep(.1)\n            if not request.exists():\n                return\n        if request.read_text() == token:\n            request.unlink()\n        raise RuntimeError(\"No Colibri launcher acknowledged the request. Use the original launcher to stop it.\")\n    sys.path.insert(0, runtime)\n    import setup_catalog as catalog\n    entries = {m.id:m for m in catalog.CATALOG if m.modality==\"text\"}\n    if operation == \"list\":\n        print(json.dumps([dict(id=m.id,name=m.name,gb=m.disk_gb,repo=m.repo,ram=m.ram_min_gb,\n            summary=m.summary,license=m.license_note) for m in entries.values()]))\n        return\n    import setup_flow as flow\n    import setup_download\n    root, key = Path(sys.argv[3]).resolve(), sys.argv[4]\n    if not re.fullmatch(r\"[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\",key):\n        raise ValueError(\"Invalid model identifier\")\n    if len(sys.argv)>5:\n        from dataclasses import replace\n        repo, filename = sys.argv[5:7]\n        if key in entries or not re.fullmatch(r\"[\\w.-]+/[\\w.-]+\",repo) or not re.fullmatch(r\"[\\w.-]+\\.gguf\",filename) or \"..\" in repo+filename:\n            raise ValueError(\"Invalid custom GGUF source\")\n        entry=replace(entries[\"bonsai-9b\"], id=key, name=key, repo=repo, revision=\"main\", include=(filename,), exclude=(), post_install=((\"gguf_link\",\"gguf.json\"),))\n    else:\n        entry = entries[key]\n    folder = root / key\n    if not root.is_dir() or folder.resolve().parent != root or folder.is_symlink():\n        raise ValueError(\"Choose a local models folder\")\n    marker = folder / \".obsidian-colibri-pending\"\n    identity = entry.repo + \"@\" + entry.revision + str(entry.include)\n    if folder.exists():\n        if not marker.is_file() or marker.read_text() != identity:\n            raise ValueError(\"That folder already exists. Refresh installed models or choose another location.\")\n    else:\n        folder.mkdir()\n        marker.write_text(identity)\n    class Progress(flow.UI):\n        def progress(self, line, force=False):\n            if force or time.monotonic()-self._last_progress >= 1:\n                self._last_progress = time.monotonic()\n                print(line.strip(),flush=True)\n    ui=Progress(False)\n    if not setup_download.is_complete(str(folder)):\n        flow.download_model(ui,entry,str(folder),verify=True)\n    if not setup_download.is_complete(str(folder)):\n        raise RuntimeError(\"Incomplete download. Select Download to resume.\")\n    flow.run_post_install(entry,runtime,str(folder),ui)\n    flow.seed_expert_profile(entry,str(folder),out=ui.say)\n    if not (folder/\"config.json\").is_file() or not any((folder/f).is_file() for f in (\"tokenizer.json\",\"tokenizer-compat/tokenizer.json\")):\n        raise RuntimeError(\"The checkpoint needs additional Colibri setup before it can be used.\")\n    marker.unlink()\ntry:\n    main()\nexcept Exception as e:\n    print(str(e),file=sys.stderr)\n    sys.exit(1)\n";

function modelList(p){
  let list=[];
  try{list=installedModels(p.models);}catch{}
  for(const folder of p.extraModels||[]){
    try{if(installedModels(folder).includes(folder))list.push(folder);}catch{}
  }
  return [...new Set(list)].sort();
}
function customEntry(id,repo,file){
  if(!/^[a-z0-9][a-z0-9_-]{0,65}$/.test(id)||!/^[\w.-]+\/[\w.-]+$/.test(repo)||
     !/^[\w.-]+\.gguf$/.test(file)||repo.includes('..')||file.includes('..')||repo.split('/').some(v=>v.startsWith('.')))
    throw Error('Use a short lowercase ID, owner/repository and an exact single GGUF filename.');
  return {id:'custom-'+id,repo,file,name:id+' (custom)',summary:'Single GGUF. Check architecture support and the license before downloading.'};
}
function managerCommand(p,operation,entry){
  if(operation==='stop'){
    if(!/^\d+$/.test(p.port)||+p.port<1024||+p.port>65535)throw Error('Invalid local port.');
    return ['stop',String(+p.port)];
  }
  if(operation==='list')return ['list'];
  if(operation!=='download'||!entry||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(entry.id))throw Error('Select a catalog entry.');
  if(!/^[a-z]:[\\/]/i.test(p.models)||installedModels(p.models).includes(p.models))throw Error('Choose a parent models directory, not a single checkpoint.');
  const args=['download',p.models,entry.id];
  if(entry.file){
    const checked=customEntry(entry.id.slice(7),entry.repo,entry.file);
    if(checked.id!==entry.id)throw Error('Invalid custom entry.');
    args.push(entry.repo,entry.file);
  }
  return args;
}
async function runManager(plugin,operation,entry,signal,progress){
  const path=require('node:path'),fs=require('node:fs'),p={...plugin.preferences.colibriLocal};
  const args=managerCommand(p,operation,entry);
  const runtime=[p.directory,path.join(p.directory,'c')].find(dir=>/^[a-z]:[\\/]/i.test(dir)&&fs.existsSync(path.join(dir,'coli'))&&fs.existsSync(path.join(dir,'setup_catalog.py')));
  if(!runtime)throw Error('Select a trusted Colibri runtime containing coli and setup_catalog.py.');
  const {exe,prefix}=await findPython(p.python,signal,plugin.colibriSetup.storePython);
  signal.throwIfAborted();
  const output=await new Promise((resolve,reject)=>{
    const child=require('node:child_process').spawn(exe,[...prefix,'-I','-B','-u','-c',CATALOG_HELPER,runtime,...args],
      {cwd:runtime,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],signal});
    let out='',errors='',failure;
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      out=(out+chunk).slice(-512000);
      if(operation==='download')progress(out.trim().split(/\r?\n/).pop().slice(-220));
    });
    child.stderr.on('data',chunk=>{errors=(errors+chunk).slice(-1500);});
    child.once('error',e=>{failure=e;});
    child.once('close',code=>{
      if(signal.aborted)return reject(Error('Canceled. Download again to resume incomplete files.'));
      if(failure)return reject(failure);
      if(code!==0)return reject(Error(errors.trim().split(/\r?\n/).pop().replace(/hf_\w+/g,'[redacted]').replace(/https?:\/\/\S+/g,'[URL]').slice(-320)||'Colibri helper failed.'));
      resolve(out);
    });
  });
  if(operation==='list')return JSON.parse(output);
  if(operation==='stop'){
    for(let i=0;i<60;i++){
      signal.throwIfAborted();
      try{await freePort(+p.port);return;}catch{await new Promise(done=>setTimeout(done,500));}
    }
    throw Error('Stop acknowledged, but the port is still busy. Check the original launcher.');
  }
}
function catalogControls(plugin,root,redraw){
  const p=plugin.preferences.colibriLocal,state=plugin.modelManager;
  const save=()=>plugin.app.saveLocalStorage(STORE,plugin.preferences);
  const busy=!!state.job,active=!!plugin.localServer.run;
  const refresh=()=>{
    if(plugin.disposed)return;
    if(plugin.settings?.visible&&plugin.preferences.provider==='colibri')plugin.settings.display();
    else plugin.managerRefresh?.();
  };
  const action=async(operation,entry)=>{
    if(state.job||plugin.disposed)return;
    if(operation==='stop'&&(plugin.localServer.run||!root.ownerDocument.defaultView.confirm('Ask the external Colibri server on port '+p.port+' to stop? This interrupts its active clients.')))return;
    if(operation==='download'&&!root.ownerDocument.defaultView.confirm('Download '+entry.name+' from '+entry.repo+' into '+p.models+'? '+(entry.gb?entry.gb+' GB.':'Size unknown. Check available disk space.')))return;
    const ctrl=new AbortController();
    state.job={operation,ctrl};state.message=operation==='list'?'Reading the installed Colibri catalog…':operation==='stop'?'Waiting for the local port to close…':'Preparing '+entry.name+'…';
    refresh();
    try{
      const value=await runManager(plugin,operation,entry,ctrl.signal,line=>{
        state.message=entry.name+' · '+line;
        if(state.status?.isConnected)state.status.setText(state.message);
      });
      if(operation==='list'){state.entries=value;state.message=value.length+' text models in this Colibri release.';}
      else if(operation==='stop'){state.message='Port '+p.port+' is free.';plugin.invalidate('colibri');}
      else state.message='Installed '+entry.name+'. Select it under Installed model after stopping the current server.';
    }catch(e){state.message=e.message;}
    finally{state.job=null;refresh();}
  };
  if(!active){
    const external=new Setting(root).setName('External Colibri server').setDesc('For servers started outside Obsidian. Check the local port before stopping.')
      .addButton(b=>b.setButtonText('Check port').setDisabled(busy).onClick(async()=>{
        if(!/^\d+$/.test(p.port)||+p.port<1024||+p.port>65535){external.setDesc('Choose a port from 1024 to 65535.');return;}
        const port=+p.port;
        try{await freePort(port);external.setDesc('Port '+port+' is free.');}
        catch{external.setDesc('Port '+port+' is busy. Stop external requests a graceful shutdown from Colibri only.');}
      }))
      .addButton(b=>b.setButtonText('Stop external').setDisabled(busy).onClick(()=>action('stop')));
  }
  root.createEl('h4',{text:'Model catalog'});
  const bar=new Setting(root).setName('Available downloads').setDesc(state.message||'Load the text model catalog included with your Colibri installation.')
    .addButton(b=>b.setButtonText('Load catalog').setDisabled(busy).onClick(()=>action('list')));
  state.status=bar.descEl;
  if(state.job?.operation==='download')bar.addButton(b=>b.setButtonText('Cancel download').onClick(()=>state.job?.ctrl.abort()));
  const entries=[...state.entries,...p.customModels];
  if(entries.length){
    const item=entries.find(e=>e.id===state.pick)||entries[0];
    const installed=modelList(p).some(dir=>require('node:path').basename(dir).toLowerCase()===item.id.toLowerCase());
    const row=new Setting(root).setName('Catalog model').setDesc([item.repo,item.file,item.summary,item.ram?'Minimum system RAM '+item.ram+' GB':'',item.license].filter(Boolean).join(' · '))
      .addDropdown(d=>{for(const e of entries)d.addOption(e.id,e.name+(e.gb?' · '+e.gb+' GB':''));d.setValue(item.id).setDisabled(busy).onChange(id=>{state.pick=id;redraw();});})
      .addButton(b=>b.setButtonText(installed?'Installed':'Download').setDisabled(busy||installed).onClick(()=>action('download',item)));
    if(item.file)row.addButton(b=>b.setButtonText('Unlist').setDisabled(busy).onClick(()=>{p.customModels=p.customModels.filter(e=>e.id!==item.id);save();redraw();}));
  }
  const details=root.createEl('details');details.createEl('summary',{text:'Add a model to the catalog'});
  const report=details.createDiv({cls:'setting-item-description'});
  let folder='',id='',repo='',file='';
  const existing=new Setting(details).setName('Existing Colibri model').setDesc('Register a prepared checkpoint folder. Files stay in place.')
    .addText(t=>t.setPlaceholder('Full model folder path').onChange(v=>folder=v.trim().replace(/^"|"$/g,'')))
    .addButton(b=>b.setButtonText('Add folder').setDisabled(active||busy).onClick(()=>{
      try{
        if(!installedModels(folder).includes(folder))throw Error('Choose a checkpoint with config.json and a tokenizer.');
        if(!modelList(p).includes(folder))p.extraModels.push(folder);
        p.selected=folder;save();redraw();
      }catch(e){report.setText(e.message);}
    }));
  if(p.extraModels.includes(p.selected))existing.addButton(b=>b.setButtonText('Unlist folder').setDisabled(active||busy).onClick(()=>{
    p.extraModels=p.extraModels.filter(dir=>dir!==p.selected);p.selected='';save();redraw();
  }));
  new Setting(details).setName('Custom GGUF download').setDesc('Use one Colibri-compatible GGUF at the root of a trusted Hugging Face repository. Unlisting never deletes files.')
    .addText(t=>t.setPlaceholder('short-id').onChange(v=>id=v.trim()));
  new Setting(details).setName('Repository').addText(t=>t.setPlaceholder('owner/repository').onChange(v=>repo=v.trim()));
  new Setting(details).setName('Filename').addText(t=>t.setPlaceholder('model.gguf').onChange(v=>file=v.trim()))
    .addButton(b=>b.setButtonText('Add to catalog').setDisabled(busy).onClick(()=>{
      try{
        const entry=customEntry(id,repo,file);
        if(entries.some(e=>e.id===entry.id))throw Error('That ID already exists.');
        p.customModels.push(entry);state.pick=entry.id;save();redraw();
      }catch(e){report.setText(e.message);}
    }));
}

function localControls(tab,root) {
  const plugin=tab.plugin,p=plugin.preferences.colibriLocal,server=plugin.localServer;
  const active=!!server.run,ready=!!server.run?.ready;
  const save=()=>plugin.app.saveLocalStorage(STORE,plugin.preferences);
  const field=(label,description,k,placeholder)=>{
    new Setting(root).setName(label).setDesc(description).addText(t=>t.setPlaceholder(placeholder)
      .setValue(p[k]).setDisabled(active||!!plugin.modelManager?.job).onChange(v=>{
        p[k]=v.trim().replace(/^"|"$/g,'');
        if(k==='models')p.selected='';
        save();
      }));
  };
  field('Colibri folder','Choose the installed runtime containing coli and the engine executables.','directory','Colibri runtime folder');
  field('Models folder','Choose the parent of your downloaded models or one model folder. Refresh after editing.','models','C:\\AI\\Models');
  const models=modelList(p);
  if(!active&&!models.includes(p.selected))p.selected=models[0]||'';
  const path=require('node:path');
  new Setting(root).setName('Installed model').setDesc(p.selected||'No model folders with a config and tokenizer found.')
    .addDropdown(t=>{
      if(!models.length)t.addOption('','No models found');
      for(const dir of models)t.addOption(dir,path.basename(dir));
      t.setValue(p.selected).setDisabled(active||!models.length).onChange(v=>{p.selected=v;save();tab.display();});
    }).addButton(b=>b.setButtonText('Refresh').setDisabled(active).onClick(()=>tab.display()));
  field('Python executable','Optional full path to python.exe. Leave empty for automatic detection.','python','Auto');
  field('Local API port','Listens on 127.0.0.1 only. Use a free port.','port','8000');
  const action=new Setting(root).setName('Local Colibri server').setDesc(server.status);
  const failed=/^(Start failed|Colibri exited)/.test(server.status);
  action.descEl?.setAttribute('role',failed?'alert':'status');
  if(action.descEl){
    action.descEl.style.overflowWrap='anywhere';
    action.descEl.style.color=failed?'var(--text-error)':ready?'var(--text-success)':'var(--text-normal)';
  }
  action.addButton(b=>b.setButtonText('Start').setDisabled(active||plugin.modelManager?.job?.operation==='stop').onClick(async()=>{
    try{
      if(plugin.modelManager?.job?.operation==='stop')return;
      save();
      await server.start({...p},plugin.colibriSetup);
    }catch(e){
      new Notice('Colibri start failed. '+e.message,15000);
    }
  }));
  action.addButton(b=>b.setButtonText('Stop').setDisabled(!active||server.run.controller.signal.aborted).onClick(()=>{
    plugin.setupController?.abort();
    server.stop();
  }));
  if(!ready)return;
  new Setting(root).setName('Background server').setDesc('No terminal or chat window opens. Test connection checks model output.');
  const result=root.createDiv({cls:'setting-item-description'});
  new Setting(root).setName('Test Colibri inference').setDesc('Send a small JSON test without any vault data.')
    .addButton(b=>b.setButtonText('Test connection').onClick(async()=>{
      plugin.setupController?.abort();
      const ctrl=plugin.setupController=new AbortController();
      b.setDisabled(true);
      result.setText('Testing inference…');
      try{
        const {key,model,endpoint}=server.connection();
        await testColibri({...plugin.preferences.colibri,model,endpoint},key,ctrl.signal);
        if(!ctrl.signal.aborted)result.setText('Passed. The selected model returned valid JSON.');
      }catch(e){if(!ctrl.signal.aborted)result.setText(e.message);}
      finally{if(plugin.setupController===ctrl)plugin.setupController=null;b.setDisabled(false);}
    })).addButton(b=>b.setButtonText('Cancel test').onClick(()=>{
      plugin.setupController?.abort();
      result.setText('Test canceled.');
    }));
}

const PROFILE_TIMEOUTS=[15,30,60,...COLIBRI_TIMEOUTS];
// Whitelist request settings. Clients never supply credentials or network addresses.
function normalizeProfile(p){
  if(!p||typeof p.id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,70}$/i.test(p.id))throw Error('Invalid inference profile ID.');
  if(p.provider!=null&&!['default','azure','colibri'].includes(p.provider))throw Error('Invalid profile provider.');
  return {
    id:p.id,name:(typeof p.name==='string'&&p.name.trim().slice(0,60))||p.id,
    provider:['colibri','azure'].includes(p.provider)?p.provider:'default',
    model:typeof p.model==='string'?p.model.trim().slice(0,256):'',
    temperature:Number.isFinite(p.temperature)&&p.temperature>=0&&p.temperature<=2?p.temperature:null,
    context:COLIBRI_CONTEXTS.includes(p.context)?p.context:null,
    output:COLIBRI_OUTPUTS.includes(p.output)?p.output:null,
    timeout:PROFILE_TIMEOUTS.includes(p.timeout)?p.timeout:null,
    reasoning:['on','off'].includes(p.reasoning)?p.reasoning:'default'
  };
}
// Stateless settings component. The consumer owns storage, activation and cancellation.
function profileControls(container,{state,save,localOnly=false},prefs){
  const list=state.profiles;
  function display(){
  container.empty();
  const root=container;
  const selected=list.find(p=>p.id===state.activeId);
  if(!selected)throw Error('No active profile selected.');
  const choose=id=>{state.activeId=id;save();display();};
  const select=new Setting(root).setName('Active inference profile')
    .setDesc(localOnly?'Used by this plugin. Local Colibri only.':'Used for all AI requests from this plugin.')
    .addDropdown(c=>c.addOptions(Object.fromEntries(list.map(p=>[p.id,p.name]))).setValue(selected.id).onChange(choose));
  select.addButton(b=>b.setButtonText('Duplicate').onClick(()=>{
    const id='custom-'+Date.now().toString(36);
    let n=1,name;
    do{name=selected.name.slice(0,45)+' copy '+n++;}while(list.some(p=>p.name===name));
    list.push({...selected,id,name});
    choose(id);
  }));
  if(list.length>1)select.addButton(b=>b.setButtonText('Delete').onClick(()=>{
    const next=list.find(p=>p!==selected);
    if(!root.ownerDocument.defaultView.confirm('Delete '+selected.name+' and activate '+next.name+'?'))return;
    list.splice(list.indexOf(selected),1);
    choose(next.id);
  }));
  new Setting(root).setName('Profile name').addText(c=>{
    c.setValue(selected.name);
    c.inputEl.maxLength=60;
    c.inputEl.onchange=()=>{
      const name=c.getValue().trim();
      if(!name||list.some(p=>p!==selected&&p.name.toLowerCase()===name.toLowerCase())){
        new Notice('Choose a unique, nonempty profile name.');c.setValue(selected.name);return;
      }
      selected.name=name;save();display();
    };
  });
  const option=(key,name,items,numeric=false)=>{
    new Setting(root).setName(name).addDropdown(c=>c.addOptions(items).setValue(String(selected[key]??'default')).onChange(value=>{
      selected[key]=numeric?(value==='default'?null:Number(value)):value;
      if(key==='provider')selected.model='';
      save();
      if(key==='provider')display();
    }));
  };
  const numbers=(values,suffix='')=>Object.fromEntries([['default','Use provider default'],...values.map(n=>[String(n),n+suffix])]);
  if(!localOnly)option('provider','Profile provider',{default:'Use default provider',colibri:'Colibri',azure:'Azure OpenAI'});
  const provider=selected.provider==='default'?prefs.provider:selected.provider;
  new Setting(root).setName(provider==='azure'?'Deployment override':'Model override')
    .setDesc(provider==='colibri'&&prefs.colibriLocal?.managed?'Leave blank to use the loaded model. The managed server runs one model at a time.':'Leave blank to use the provider default. Enter an ID served by the configured endpoint.')
    .addText(c=>c.setPlaceholder('Use provider default').setValue(selected.model).onChange(value=>{selected.model=value.trim().slice(0,256);save();}));
  option('temperature','Temperature',numbers([0,0.1,0.2,0.3,0.4,0.5,0.6,0.7,0.8,0.9,1,1.2,1.5,2]),true);
  option('context','Context budget',numbers(COLIBRI_CONTEXTS,' tokens'),true);
  option('output','Maximum output',numbers(COLIBRI_OUTPUTS,' tokens'),true);
  option('timeout','Timeout',numbers(PROFILE_TIMEOUTS,' seconds'),true);
  if(provider==='colibri')option('reasoning','Live reasoning',{default:'Use provider default',on:'On',off:'Off'});
  }
  display();
}

class EngineSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  hide() { this.visible=false; this.plugin.portScan?.abort(); this.plugin.setupController?.abort(); this.plugin.modelManager.status=null; }
  display() {
    this.visible=true;
    this.plugin.setupController?.abort();
    const root = this.containerEl;
    root.empty();
    const plugin = this.plugin;
    const prefs = plugin.preferences;
    const provider = prefs.provider;
    const profile = prefs[provider];
    const session = plugin.session[provider];
    const changed = (persist = true) => {
      if(provider==='colibri')plugin.setupController?.abort();
      plugin.invalidate(provider);
      if (persist) this.app.saveLocalStorage(STORE, prefs);
    };
    new Setting(root).setName('Provider connections').setDesc('Manage connection defaults here. Each client plugin manages its own inference profiles.');
    new Setting(root).setName("Model provider").setDesc("Choose the default provider and edit its connection below. Profiles with their own provider keep that selection.").addDropdown(control => control
      .addOptions({colibri:"Colibri", azure:"Azure OpenAI"})
      .setValue(prefs.provider).onChange(value => {
        prefs.provider = value;
        plugin.invalidate();
        this.app.saveLocalStorage(STORE,prefs);
        this.display();
      }));
    const local=provider==='colibri' && prefs.colibriLocal;
    const managed=local?.managed;
    if(local){
      new Setting(root).setName('Server control').setDesc('Choose Local to download models and manage Colibri in Obsidian. External connects to a server you run separately.')
        .addDropdown(t=>t.addOptions({managed:'Local (managed by Obsidian)',external:'External server'})
          .setValue(managed?'managed':'external').setDisabled(!!plugin.localServer.run||!!plugin.modelManager.job)
          .onChange(v=>{local.managed=v==='managed';changed();this.display();}));
    }
    if(local)portControls(plugin,root,()=>this.display());
    if(managed){
      localControls(this,root);
      catalogControls(plugin,root,()=>this.display());
    }
    else {
      let password;
      new Setting(root).setName("API base URL").setDesc(provider === "colibri" ? "Use a running Colibri server. HTTP is restricted to loopback; remote servers require HTTPS." : "Azure requires HTTPS.").addText(control => control
        .setPlaceholder(provider === "azure" ? "https://RESOURCE.openai.azure.com" : COLIBRI_BASE)
        .setValue(profile.endpoint).onChange(value => {
          profile.endpoint = value.trim();
          session.key = "";
          password.setValue("");
          changed();
        }));
      new Setting(root).setName(provider === "azure" ? "Deployment name" : "Model name")
        .addText(control => control.setValue(profile.model).onChange(value => {
          profile.model = value.trim();
          changed();
        }));
      new Setting(root).setName("API key").setDesc(provider === "azure" ? "Required for this session." : "Optional for this session.")
        .addText(control => {
          password = control;
          control.inputEl.type = "password";
          control.inputEl.autocomplete = "off";
          control.setValue(session.key).onChange(value => { session.key = value; changed(false); });
        });
      if(provider==='colibri'){
        const report=root.createDiv({cls:'setting-item-description'});report.style.whiteSpace='pre-wrap';
        const modelSelect=root.createEl('select');modelSelect.setAttribute('aria-label','Discovered Colibri models');modelSelect.hidden=true;
        const live=()=>report.isConnected&&prefs.provider==='colibri';
        let discoveredEndpoint='',discoveredKey='';
        const run=async task=>{
          plugin.setupController?.abort();const controller=new AbortController();plugin.setupController=controller;
          const snapshot=JSON.stringify(profile),key=session.key;
          const valid=()=>live()&&!controller.signal.aborted&&snapshot===JSON.stringify(profile)&&key===session.key;
          try{await task(controller.signal,valid);}catch(e){if(valid())report.setText(e.message||'Colibri request failed.');}
          finally{if(plugin.setupController===controller)plugin.setupController=null;}
        };
  
        new Setting(root).setName('Discover served models').setDesc('Queries /v1/models only. No vault content is sent.').addButton(b=>b.setButtonText('Discover').onClick(()=>run(async(signal,valid)=>{
          modelSelect.hidden=true;report.setText('Discovering Colibri models…');const ids=await colibriModels(profile.endpoint,session.key,signal);if(!valid())return;
          discoveredEndpoint=profile.endpoint;discoveredKey=session.key;modelSelect.empty();modelSelect.createEl('option',{text:'Select a served model',attr:{value:''}});
          for(const id of ids)modelSelect.createEl('option',{text:id,attr:{value:id}});modelSelect.value=ids.includes(profile.model)?profile.model:'';modelSelect.hidden=false;report.setText('Server returned '+ids.length+' model ID(s). Select a model above, or enter its ID manually.');
        })));
        modelSelect.onchange=()=>{if(!modelSelect.value||discoveredEndpoint!==profile.endpoint||discoveredKey!==session.key)return;profile.model=modelSelect.value;changed();this.display();};
        new Setting(root).setName('Test Colibri inference').setDesc('Test with synthetic input only.').addButton(b=>b.setButtonText('Test connection').onClick(()=>run(async(signal,valid)=>{report.setText('Testing Colibri generation...');await testColibri(profile,session.key,signal);if(valid())report.setText('Connection and JSON test passed.');}))).addButton(b=>b.setButtonText('Cancel').onClick(()=>{plugin.setupController?.abort();report.setText('Setup request canceled.');}));
      }
    }
    if(provider==='colibri'){
      new Setting(root).setName('Show live Colibri reasoning')
        .setDesc('Request thinking and display it in clients that support live reasoning. This can increase response time and use more output tokens. Reasoning stays in the chat view and is excluded from exports.')
        .addToggle(t=>t.setValue(profile.liveReasoning).onChange(value=>{profile.liveReasoning=value;changed();}));
      new Setting(root).setName('Context budget').setDesc('Match the context configured in the running Colibri engine. This is a client budget, not a server configuration change.').addDropdown(c=>c.addOptions(Object.fromEntries(COLIBRI_CONTEXTS.map(n=>[String(n),n.toLocaleString()+' tokens']))).setValue(String(profile.context)).onChange(v=>{profile.context=Number(v);changed();}));
      new Setting(root).setName('Maximum output per call').setDesc('Includes reasoning tokens if the model uses them. D&D Compendium — AI Engine reserves 2,048 tokens.').addDropdown(c=>c.addOptions(Object.fromEntries(COLIBRI_OUTPUTS.map(n=>[String(n),String(n)]))).setValue(String(profile.output)).onChange(v=>{profile.output=Number(v);changed();}));
      new Setting(root).setName('Request timeout').setDesc('Allow more time for disk-streamed models. Stop cancels the client request; the engine may finish its current step.').addDropdown(c=>c.addOptions(Object.fromEntries(COLIBRI_TIMEOUTS.map(n=>[String(n),n+' seconds']))).setValue(String(profile.timeout)).onChange(v=>{profile.timeout=Number(v);changed();}));
    }
    new Setting(root).setName("Allow passage sharing")
      .setDesc("On by default for this provider. Enabled clients may send prompts and relevant passages to this provider. Turning this off blocks client inference requests.")
      .addToggle(control => {
        control.setValue(session.consent).onChange(value => { session.consent = value; prefs.passageSharing[provider] = value; changed(); });
      });
  }
}

module.exports = class AIEngine extends Plugin {
  inferenceConfig(localOnly=false,profile={}){
    const prefs=this.preferences,provider=profile.provider&&profile.provider!=='default'?profile.provider:prefs.provider;
    if(this.disposed||!this.session[provider]?.consent)throw Error('Allow passage sharing in D&D Compendium — AI Engine settings.');
    if(localOnly&&provider!=='colibri')throw Error('Select local Colibri for local-only requests.');
    const {endpoint,model,key}=provider==='colibri'&&prefs.colibriLocal?.managed
      ?this.localServer.connection():{...prefs[provider],key:this.session[provider].key};
    if(provider==='colibri'&&prefs.colibriLocal?.managed&&profile.model&&profile.model!==model)
      throw Error('The profile requires '+profile.model+'. Load it in D&D Compendium — AI Engine or clear its model override.');
    const selected=profile.model||model;
    if(!endpoint||!selected||(provider==='azure'&&!key))throw Error('Configure the connection in D&D Compendium — AI Engine settings.');
    const config=provider==='colibri'?colibriConfig({...prefs.colibri,endpoint,model:selected},key):azureConfig(endpoint,selected,key);
    if(profile.context)config.context=profile.context;
    if(profile.output)config.output=profile.output;
    if(profile.timeout)config.timeout=profile.timeout*1000;
    config.temperature=profile.temperature;
    config.reasoning=profile.reasoning;
    config.liveReasoning=provider==='colibri'&&(profile.reasoning==='on'||(profile.reasoning!=='off'&&prefs.colibri.liveReasoning));
    if(localOnly&&!['127.0.0.1','localhost','[::1]'].includes(config.url.hostname))throw Error('Local-only requests require a loopback Colibri connection.');
    return config;
  }


  invalidate(provider){
    if(provider)this.providerRevision[provider]++;
    else this.generation++;
    for(const c of this.requests)if(!provider||c.provider===provider)c.abort();
  }

  // Clients receive a scoped connection, never a provider config or session key.
  connect({localOnly=false,profile:input,clientId='',profileId}={}){
    if(profileId!==undefined)throw Error('Pass the active profile object instead of a shared ID.');
    const profile=input===undefined?{}:normalizeProfile(input);
    const config=this.inferenceConfig(localOnly,profile);
    const provider=config.colibri?'colibri':'azure';
    const generation=this.generation,epoch=this.providerRevision[provider];
    const secret=(config.headers.Authorization||config.headers['api-key']||'').replace(/^Bearer /,'');
    const redact=text=>secret?text.split(secret).join('[redacted]'):text;
    const available=()=>!this.disposed&&generation===this.generation&&epoch===this.providerRevision[provider];
    return Object.freeze({
      promptSchema:!!config.colibri,protocol:config.colibri?'colibri-openai-chat':'azure-openai-chat',
      profileId:profile.id,profileName:profile.name,temperature:config.temperature,provider,model:config.model,context:config.context,
      output:config.output,timeout:config.timeout,liveReasoning:config.liveReasoning,
      scope:[this.instance,generation,provider,epoch].join('-'),redact,
      complete:async (messages,options={})=>{
        if(!available())throw Error('D&D Compendium — AI Engine settings changed. Retry the request.');
        const {signal,onResult,onReasoning,maxTokens,timeoutMs,structured}=options;
        signal?.throwIfAborted();
        const controller=new AbortController(),cancel=()=>controller.abort();
        controller.clientId=clientId;
        controller.provider=provider;
        this.requests.add(controller);
        signal?.addEventListener('abort',cancel,{once:true});
        try{
          const settings={...config,onResult,onContent:!structured&&typeof options.onContent==='function'?options.onContent:undefined,onReasoning:config.liveReasoning?onReasoning:undefined,structured:!!structured};
          if(options.reasoning==='off'||(config.colibri&&!config.liveReasoning)){
            settings.reasoning='off';
            settings.onReasoning=undefined;
          }
          if(Number.isSafeInteger(maxTokens)&&maxTokens>0)settings.output=Math.min(maxTokens,config.output||maxTokens);
          if(Number.isSafeInteger(timeoutMs)&&timeoutMs>0)settings.timeout=Math.min(timeoutMs,config.timeout||120000);
          const answer=await complete(settings,messages,controller.signal);
          controller.signal.throwIfAborted();
          return answer;
        }finally{
          this.requests.delete(controller);
          signal?.removeEventListener('abort',cancel);
        }
      }
    });
  }
  onload(){
    this.disposed=false;
    this.generation=0;
    this.providerRevision={azure:0,colibri:0};
    this.instance=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    this.requests=new Set();
    this.modelManager={entries:[],job:null,message:'',pick:''};

    const saved=this.app.loadLocalStorage(STORE)??this.app.loadLocalStorage(LEGACY)??{};
    if(Array.isArray(saved.profiles)){
      const archive=[];
      for(const p of saved.profiles)try{archive.push(normalizeProfile(p));}catch{}
      this.app.saveLocalStorage('ai-engine-legacy-profiles',archive);
    }
    this.preferences = {

      provider: saved.provider === "azure" ? "azure" : "colibri",
      colibri: colibriProfile(saved.colibri||{}),
      passageSharing: {colibri:saved.passageSharing?.colibri!==false,azure:saved.passageSharing?.azure!==false},
      azure: { endpoint: saved.azure?.endpoint || "", model: saved.azure?.model || "" },
    };
    if(typeof process!=='undefined'&&process.platform==='win32'){
      const {prefs,setup}=localDefaults(saved.colibriLocal);
      if(typeof saved.colibriLocal?.managed!=='boolean' && !this.preferences.colibri.model && this.preferences.colibri.endpoint===COLIBRI_BASE)
        prefs.managed=true;
      this.preferences.colibriLocal=prefs;
      this.colibriSetup=setup;
      this.localServer=new LocalColibri(message=>{
        if(this.disposed)return;
        const failed=/^(Start failed|Colibri exited)/.test(message);
        if(typeof Notice==='function'&&(failed||message.startsWith('Ready')||message==='Stopped'))
          new Notice('D&D Compendium — AI Engine - '+message,failed?15000:5000);
        const editing=this.preferences.provider==='colibri';
        if(!this.localServer.run?.ready){
          if(editing)this.setupController?.abort();
          this.invalidate('colibri');
        }
        if(this.settings?.visible&&editing)this.settings.display();
        this.managerRefresh?.();
      });
      if(typeof window!=='undefined')this.registerDomEvent(window,'beforeunload',()=>{this.modelManager.job?.ctrl.abort();this.localServer.stop();});
      this.register(()=>this.localServer.stop());
    }
    this.app.saveLocalStorage(STORE,this.preferences);
    const sharing=this.preferences.passageSharing;
    this.session = {colibri:{key:"",consent:sharing.colibri},azure:{key:"",consent:sharing.azure}};
    this.settings=new EngineSettings(this.app,this);
    this.addSettingTab(this.settings);
    this.api=Object.freeze({version:2,connect:options=>this.connect(options),
      renderColibriManager:root=>{
        if(!this.localServer)return;
        const p=this.preferences.colibriLocal;
        const display=()=>{
          root.empty();
          if(this.disposed)return;
          root.createEl('h3',{text:'Colibri server and models'});
          new Setting(root).setName('Manage Colibri in Obsidian').setDesc('Shared with AI Engine. Stop the current server before switching models. Use Colibri with a blank model override in your active profile.')
            .addToggle(t=>t.setValue(p.managed).setDisabled(!!this.localServer.run||!!this.modelManager.job).onChange(value=>{
              p.managed=value;this.invalidate('colibri');this.app.saveLocalStorage(STORE,this.preferences);display();
            }));
          portControls(this,root,display);
          if(p.managed){localControls({plugin:this,display},root);catalogControls(this,root,display);}
        };
        this.managerRefresh=display;display();
        return ()=>{if(this.managerRefresh===display){this.portScan?.abort();this.managerRefresh=null;this.modelManager.status=null;}};
      },
      renderProfileEditor:(root,options)=>profileControls(root,options,this.preferences)
    });
  }
  onunload(){
    this.disposed=true;
    this.portScan?.abort();this.managerRefresh=null;this.modelManager?.job?.ctrl.abort();
    this.invalidate();
    this.setupController?.abort();
    this.localServer?.stop();
  }
};
