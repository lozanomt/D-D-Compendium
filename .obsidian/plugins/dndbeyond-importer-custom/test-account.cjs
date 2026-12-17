const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const {test}=require("node:test");
let view,closed=0,attempts=0;
class Element {
  constructor(){this.style={};this.children=[];this.ownerDocument={createElement:()=>new Element()};}
  createDiv(){return this.createEl();}
  createEl(){const el=new Element();this.children.push(el);return el;}
  addClass(){}
  setAttribute(k,v){this[k]=v;}
  appendChild(v){view=v;v.isConnected=true;}
  remove(){this.isConnected=false;}
  addEventListener(k,f){this[k]=f;}
  getURL(){return this.src;}
  async executeJavaScript(code){
    if(code.endsWith("(true)")){attempts++;return {requested:true};}
    return {name:"Sample"};
  }
  empty(){}
}
class Modal {
  constructor(){this.modalEl=new Element();this.contentEl=new Element();}
  setTitle(){}
  open(){this.onOpen();}
  close(){closed++;this.onClose();}
}
async function load(path,code=200){
  view.src="https://www.dndbeyond.com"+path;
  view["did-navigate"]({httpResponseCode:code});
  await view["did-finish-load"]();
}
test("account settings verify the session, sign out and handle failed checks",async()=>{
  const mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(__dirname+"/lib/account.js","utf8"),{
    module:mod,require:()=>({Platform:{isDesktopApp:true},Modal}),
    crypto:require("node:crypto").webcrypto,TextEncoder,URL,setTimeout,clearTimeout
  });
  const plugin={app:{vault:{adapter:{getBasePath:()=>"/example"}}}};
  const setting={controlEl:new Element(),descEl:new Element()};
  mod.exports.settings(plugin)[0].render(setting);
  assert.equal(setting.controlEl.children[0].children.length,3);
  const [login,verify,logout]=setting.controlEl.children[0].children;
  const status=setting.descEl.children[0];
  for(let i=0;!view && i<100;i++) await new Promise(r=>setTimeout(r,10));
  assert.ok(view,status.textContent);
  const partition=view.partition;
  await load("/sign-in");
  assert.equal(login.hidden,false);
  await login.click();
  await load("/sign-in");
  await load("/");
  assert.equal(view.src,"https://www.dndbeyond.com/account/licenses");
  await load("/account/licenses");
  assert.equal(closed,1);
  assert.match(status.textContent,/Connected as Sample/);
  await logout.click();
  assert.equal(view.partition,partition);
  await load("/account/licenses");
  assert.equal(attempts,1);
  await load("/sign-in");
  assert.equal(status.textContent,"Signed out.");
  await verify.click();
  await load("/account/licenses",503);
  assert.match(status.textContent,/Could not verify/);
  await verify.click();
  mod.exports.close(plugin);
  assert(!view.isConnected);
});

test("spell discovery separates listing names, readable details, redirects and errors",async()=>{
  const mod={exports:{}};
  const source=fs.readFileSync(__dirname+"/lib/account.js","utf8");
  vm.runInNewContext(source+"\nmodule.exports.discover=discover;",{
    module:mod,require:()=>({Modal,Platform:{isDesktopApp:true}})
  });
  const path="/spells/14595-shadow-blade";
  const target={name:"Shadow Blade",path};
  let mark,choices,data;
  const run={status:{},mark:(_,label)=>{mark=label;},addChoices:links=>{choices=links;},
    hasSrdSpell:()=>false,view:{executeJavaScript:async()=>data}};
  const visit=(url,status=200,current=true)=>mod.exports.discover(run,new URL(url),status,()=>current);
  data={links:[[path,target.name]]};
  await visit("https://www.dndbeyond.com/spells");
  assert.deepEqual(choices,data.links);
  assert.equal(mark,undefined);
  for (const route of ["/category/book","/BB-ForgottenRealms-25/4712000?pid=D4712000"]) {
    run.target=target;
    await visit("https://marketplace.dndbeyond.com"+route);
    assert.equal(mark,"Store");
  }
  run.target=target;
  await visit("https://marketplace.dndbeyond.com.invalid/category/book");
  assert.equal(mark,"Unverified");
  data={name:target.name,signedIn:true,source:"Sample source"};
  run.target=target;
  await visit("https://www.dndbeyond.com"+path,200,false);
  assert.equal(mark,"Unverified");
  await visit("https://www.dndbeyond.com"+path);
  assert.equal(mark,"Readable");
  assert.match(run.status.textContent,/Sample source/);
  run.target=target;
  await visit("https://www.dndbeyond.com"+path,503);
  assert.equal(mark,"Unverified");
});
