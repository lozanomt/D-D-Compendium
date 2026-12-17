const test=require("node:test");
const assert=require("node:assert/strict");
const {scan,checkpoint,limiter,readPage}=require("./lib/library-import.js");
const pause=()=>new Promise(resolve=>setTimeout(resolve,2));
test("a lock belongs to one entry and conflicting links require a detail check",()=>{
  const url=new URL("https://www.dndbeyond.com/classes");
  const link=(path,locked)=>({origin:url.origin,pathname:"/classes/"+path,closest:()=>null,
    matches:()=>locked,getClientRects:()=>[{}]});
  const main={querySelectorAll:()=>[link("1-a",true),link("2-b",true),link("2-b",false)]};
  const doc={querySelectorAll:()=>[],querySelector:q=>q.startsWith("main")?main:null};
  assert.deepEqual(readPage("classes",true,true,doc,url,true).locked,["/classes/1-a"]);
});
test("two readers, serial writes, saved routes, deleted files and account isolation",async()=>{
  const data=new Map();
  const localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const plugin={manifest:{version:"test"},app:{workspace:{containerEl:{ownerDocument:{defaultView:{localStorage}}}}}};
  const result={locked:0,issues:[]};
  const restore=name=>checkpoint(plugin,"partition",name,result);
  const state=await restore("first");
  let busy=0,peak=0,writing=false,loads=0;
  const saved=[];
  const load=async(url,c,list)=>{
    if(list){loads++;return {path:"/"+c,pages:[],links:["a","b","c","d"].map(x=>"/"+c+"/"+x),locked:["/"+c+"/d"]};}
    assert(!url.endsWith("/d"));
    peak=Math.max(peak,++busy);await pause();busy--;
    return {body:"fixture"};
  };
  const save=async entry=>{
    assert(!writing);writing=true;await pause();writing=false;
    saved.push(entry.path);return entry.path+".md";
  };
  const signal=new AbortController().signal;
  await assert.rejects(scan(async(...args)=>{
    if(args[1]==="backgrounds") throw Error("interruption");
    return load(...args);
  },save,()=>{},signal,result,state),/interruption/);
  state.flush(true);
  assert.equal((await restore("another")).done.size,0);
  const resume=await restore("first");
  await scan(load,save,()=>{},signal,result,resume,path=>path!=="/classes/a.md");
  assert.equal(peak,2);assert.equal(loads,8);assert.equal(result.resumed,2);
  assert.equal(saved.length,25);assert.equal(new Set(saved).size,24);
  resume.clear();assert.equal(data.size,0);
});
test("a rate-limit cooldown cancels immediately on Stop",async()=>{
  const ctrl=new AbortController();
  const run=limiter(ctrl.signal,message=>{assert.match(message,/90 seconds/);ctrl.abort();});
  await assert.rejects(run(async()=>({throttle:429,after:"90"})),/stopped/);
});

test("lightweight request stays on the signed-in origin and respects Retry-After",async()=>{
  const src=require("node:fs").readFileSync(__dirname+"/lib/library-import.js","utf8");
  const location=new URL("https://www.dndbeyond.com/spells");
  let calls=0;
  const fetch=async(url,opts)=>{
    calls++;
    assert.equal(opts.credentials,"same-origin");
    assert.equal(opts.redirect,"manual");
    return {status:429,headers:{get:()=>"75"}};
  };
  const quick=require("node:vm").runInNewContext("("+src.slice(src.indexOf("async function lightweight"),src.indexOf("function browser("))+")",{URL,location,fetch,AbortSignal});
  assert.equal(await quick("https://example.invalid/"),null);
  const response=await quick(location.href+"/123-test");
  assert.equal(response.throttle,429);assert.equal(response.after,"75");assert.equal(calls,1);
});
