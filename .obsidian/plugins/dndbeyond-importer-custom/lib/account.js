"use strict";
const {Modal,Platform}=require("obsidian");
const origin="https://www.dndbeyond.com";
const licenses="/account/licenses";
const sessions=new WeakMap();

// Keep the same persistent partition as the original sign-in panel.
async function partitionFor(plugin) {
  const path=plugin.app.vault.adapter.getBasePath();
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(path));
  return "persist:dndcustom-"+Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
}

// Runs only on the protected account page. Return the public display name
// and verification result, never the account page or session credentials.
function accountPage(signOut) {
  if (location.origin!=="https://www.dndbeyond.com" || location.pathname.replace(/\/$/,"")!=="/account/licenses") return null;
  const text=document.body.innerText;
  const links=Array.from(document.querySelectorAll("a[href]"));
  const profile=links.find(a=>a.origin===location.origin && /^\/profile\/[^/]+\/?$/i.test(a.pathname));
  const logout=Array.from(document.querySelectorAll("a,button,[role=menuitem]")).find(el=>
    /^(log|sign)\s*out$/i.test(el.textContent.trim()) &&
    (!el.href || el.origin===location.origin));
  if (!/entitlements|licenses and purchases|product licenses|current product licenses/i.test(text) &&
      !(/licenses/i.test(text) && (profile || logout))) return null;
  if (signOut && logout) {
    logout.click();
    return {requested:true};
  }
  // The compact account menu places the display name beside the avatar.
  const menu=Array.from(document.querySelectorAll('[role="menu"],menu')).find(el=>
    el.querySelector('a[href$="/account"]') && el.querySelector('img[alt="User avatar"]'));
  let name=profile?.pathname.split("/")[2] || document.querySelector(".user-interactions-profile__name, .user-profile__name")?.textContent.trim();
  if (!name && menu) {
    const walker=document.createTreeWalker(menu,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node=walker.currentNode;
      if (node.parentElement.closest("a,button,li,svg,style,script") || !node.textContent.trim()) continue;
      name=node.textContent.trim();
      break;
    }
  }
  return {name:name && /^[\p{L}\p{N}_.-]{1,64}$/u.test(name)?name:""};
}

// Inspect only the page opened in the signed-in panel. Keep descriptions in the viewer.
function spellPage() {
  if (location.origin!=="https://www.dndbeyond.com") return null;
  const path=location.pathname.replace(/\/$/,"");
  const spell=/^\/spells\/\d+-[a-z0-9-]+$/i;
  if (path==="/spells") {
    const links=new Map();
    for (const a of document.querySelectorAll("a[href]")) {
      if (a.origin!==location.origin || !spell.test(a.pathname) || !a.getClientRects().length) continue;
      const name=a.innerText.trim();
      if (name && name.length<=120 && !links.has(a.pathname)) links.set(a.pathname,name);
    }
    return {links:Array.from(links).slice(0,100)};
  }
  if (!spell.test(path)) return null;
  const name=document.querySelector("h1")?.innerText.trim().split("\n")[0];
  const lines=document.body.innerText.split(/\n/).map(line=>line.trim()).filter(Boolean);
  const fields=["Level","Casting Time","Range/Area","Components","Duration","School","Attack/Save","Damage/Effect"];
  const positions=fields.map(field=>lines.findIndex(line=>line.toLowerCase()===field.toLowerCase()));
  if (!name || name.length>120 || positions.some((pos,i)=>pos<0 || (i && pos<=positions[i-1]))) return null;
  const after=lines.slice(positions.at(-1)+2);
  const end=after.findIndex(line=>/^(Spell Tags:|Available For:|Comments\b)|, pg\. \d+/i.test(line));
  if (end<1 || !after.slice(0,end).some(line=>line.length>=25) ||
      after.slice(0,end).some(line=>/unlock this spell|purchase this content|you do not have access/i.test(line))) return null;
  const source=after.find(line=>/^.{1,110}, pg\. \d+$/i.test(line)) || "";
  const signedIn=Array.from(document.querySelectorAll("button,a")).some(el=>/^sign out$/i.test(el.textContent.trim()));
  return {name,source,signedIn};
}

function discoveryControls(controls,run) {
  const list=controls.createEl("select",{attr:{"aria-label":"Spell to check"}});
  list.style.maxWidth="min(260px, 100%)";
  const options=new Map();
  const choices=new Map([
    ["/spells/14595-shadow-blade","Shadow Blade"],
    ["/spells/1239804-silvery-barbs","Silvery Barbs"]
  ]);
  function add(path,name) {
    const option=list.createEl("option",{text:name});
    option.value=path;
    options.set(path,option);
  }
  for (const [path,name] of choices) add(path,name);
  run.mark=(path,label)=>{
    const option=options.get(path);
    if (option) option.textContent=choices.get(path)+" — "+label;
  };
  run.addChoices=links=>{
    for (const [path,name] of links) {
      if (!/^\/spells\/\d+-[a-z0-9-]+$/i.test(path) || choices.has(path) || run.hasSrdSpell(name)) continue;
      choices.set(path,name);
      add(path,name);
    }
  };
  controls.createEl("button",{text:"Check access"}).addEventListener("click",()=>{
    if (!choices.has(list.value)) return;
    run.status.textContent="Checking "+choices.get(list.value)+"…";
    run.target={name:choices.get(list.value),path:list.value};
    run.visit(list.value);
  });
}

async function discover(run,url,response,current) {
  const target=run.target;
  const show=(message,label="Unverified")=>{
    if (!current()) return;
    if (target) run.mark(target.path,label);
    run.target=null;
    run.status.textContent=message;
  };
  if (target && url.origin==="https://marketplace.dndbeyond.com" && response===200) {
    show(target.name+" — redirected to the store. Full text unavailable.","Store");
    return;
  }
  if (url.origin!==origin || response!==200 || !/^\/spells(?:\/\d+-[a-z0-9-]+)?\/?$/i.test(url.pathname)) {
    show("Could not verify spell access.");
    return;
  }
  const data=await run.view.executeJavaScript("("+spellPage.toString()+")()");
  if (!current()) return;
  if (data?.links) {
    run.addChoices(data.links);
    const count=data.links.filter(([,name])=>!run.hasSrdSpell(name)).length;
    show(count+" listings on this page have no SRD name match. Choose a spell to check access.");
    return;
  }
  if (!data?.name || (target && target.path!==url.pathname.replace(/\/$/,""))) {
    show("Full spell details could not be verified.");
    return;
  }
  const result=[data.name,data.source,data.signedIn?"Readable while signed in":"Readable · sign-in unconfirmed",
    run.hasSrdSpell(data.name)?"SRD name match":"No SRD name match"].filter(Boolean).join(" · ");
  show(result,data.signedIn?"Readable":"Sign-in unconfirmed");
}

class AccountPanel extends Modal {
  constructor(plugin,run) {
    super(plugin.app);
    this.run=run;
  }
  onOpen() {
    this.setTitle("D&D Beyond");
    this.modalEl.addClass("dndcustom-account");
    const controls=this.contentEl.createDiv({cls:"dndcustom-account-controls"});
    controls.createEl("button",{text:"Check account"}).addEventListener("click",this.run.verify);
    controls.createEl("button",{text:"Spells"}).addEventListener("click",()=>this.run.visit("/spells"));
    if (this.run.browse) discoveryControls(controls,this.run);
    this.run.status=this.contentEl.createDiv({attr:{role:"status","aria-live":"polite"}});
    this.run.attach(this.contentEl);
  }
  onClose() {
    this.run.cancel();
    this.contentEl.empty();
  }
}

function finish(state,kind,message) {
  const run=state.run;
  state.run=null;
  clearTimeout(run.timer);
  run.view?.remove();
  state.kind=kind;
  state.message=message;
  run.panel?.close();
  state.draw();
}

async function start(plugin,state,action) {
  if (state.run) return;
  const run={browse:action==="browse",hasSrdSpell:state.hasSrdSpell};
  state.run=run;
  state.draw();
  const active=()=>state.run===run;
  const fail=()=>{if (active()) finish(state,"unknown","Could not verify session. Try again.");};
  run.cancel=()=>{
    if (!active()) return;
    if (action==="browse") finish(state,state.kind,state.message);
    else finish(state,"unknown","Session check canceled.");
  };
  const checking=action==="verify";
  let logoutRequested=false;
  let redirected=false;
  let generation=0;
  let response=0;
  const signedOut=()=>finish(state,"out",action==="logout"?"Signed out.":"Sign-in required.");
  run.visit=path=>{
    if (!active()) return;
    if (run.target?.path!==path) run.target=null;
    if (response && run.view.getURL()===origin+path) run.view.reloadIgnoringCache();
    else run.view.src=origin+path;
  };
  run.verify=()=>{
    if (!active()) return;
    if (run.view.getURL()===origin+licenses) run.view.reloadIgnoringCache();
    else run.visit(licenses);
  };
  run.attach=container=>{
    const view=run.view=container.ownerDocument.createElement("webview");
    view.setAttribute("partition",run.partition);
    view.setAttribute("webpreferences","sandbox=yes,contextIsolation=yes,nodeIntegration=no");
    if (checking) {
      view.setAttribute("aria-hidden","true");
      view.style.cssText="position:fixed;left:-2000px;width:900px;height:600px;pointer-events:none";
      run.timer=setTimeout(fail,20000);
    }
    view.addEventListener("did-start-navigation",e=>{
      if (!e.isMainFrame || e.isInPlace) return;
      generation++;
      response=0;
      if (run.status) run.status.textContent="Loading…";
    });
    view.addEventListener("did-navigate",e=>{response=e.httpResponseCode;});
    view.addEventListener("did-fail-load",e=>{if(e.isMainFrame && e.errorCode!==-3) fail();});
    view.addEventListener("render-process-gone",fail);
    view.addEventListener("did-finish-load",async()=>{
      if (!active()) return;
      const current=generation;
      try {
        const url=new URL(view.getURL());
        if (url.href==="about:blank") return;
        if (run.status) run.status.textContent=url.origin;
        if (run.browse && (url.origin!==origin || url.pathname.startsWith("/spells"))) {
          await discover(run,url,response,()=>active() && generation===current && view.getURL()===url.href);
          return;
        }
        if (url.origin!==origin) {
          if (checking) fail();
          return;
        }
        const path=url.pathname.replace(/\/$/,"");
        if (response>=400) return fail();
        if (path==="/sign-in" || path==="/login") {
          if (checking || action==="logout" || action==="browse") return signedOut();
          redirected=false;
          run.status.textContent="Sign in on D&D Beyond to return to settings.";
          return;
        }
        if (path!==licenses) {
          if (checking) return fail();
          if (action!=="browse" && !redirected && (path==="" || path.startsWith("/account") || path==="/my-characters" || logoutRequested)) {
            redirected=true;
            run.visit(licenses);
          }
          return;
        }
        if (response!==200) return fail();
        const requestLogout=action==="logout" && !logoutRequested;
        if (requestLogout) logoutRequested=true;
        const inspect=logout=>view.executeJavaScript("("+accountPage.toString()+")("+logout+")");
        let result=await inspect(requestLogout);
        if (!result?.name && !result?.requested && action!=="logout") {
          await new Promise(resolve=>setTimeout(resolve,800));
          if (!active() || generation!==current || view.getURL()!==url.href) return;
          result=await inspect(false);
        }
        if (!active() || generation!==current || view.getURL()!==url.href) return;
        if (result?.requested) {
          run.status.textContent="Signing out…";
          run.timer=setTimeout(()=>{if (active()) run.verify();},5000);
          return;
        }
        if (!result) {
          if (checking) return fail();
          run.status.textContent="Account not verified. Complete any prompts, then select Check account.";
          return;
        }
        if (action==="logout") {
          run.status.textContent="Select Sign Out in the D&D Beyond account menu, then Check account.";
          return;
        }
        finish(state,"in","Connected"+(result.name?" as "+result.name:"")+" · Session verified");
      } catch {
        if (generation===current) fail();
      }
    });
    container.appendChild(view);
    if (typeof view.getURL!=="function") return fail();
    run.visit(action==="browse"?"/spells":licenses);
  };
  try {
    run.partition=await partitionFor(plugin);
    if (!active()) return;
    if (checking) run.attach(state.container);
    else {
      run.panel=new AccountPanel(plugin,run);
      run.panel.open();
    }
  } catch {fail();}
}

function settings(plugin,hasSrdSpell) {
  if (Platform?.isDesktopApp!==true) return [];
  return [{
    name:"D&D Beyond account",
    desc:"Uses this vault’s D&D Beyond session on this device.",
    render(setting) {
      let state=sessions.get(plugin);
      if (!state) {
        state={kind:"unknown",message:"",run:null,hasSrdSpell};
        sessions.set(plugin,state);
      }
      state.container=setting.descEl;
      const status=setting.descEl.createDiv({attr:{role:"status","aria-live":"polite"}});
      const controls=setting.controlEl.createDiv({cls:"dndcustom-account-controls"});
      function button(label,action) {
        const el=controls.createEl("button",{text:label});
        el.addEventListener("click",()=>start(plugin,state,action));
        return el;
      }
      const login=button("Sign in to D&D Beyond","login");
      const verify=button("Verify connection","verify");
      const logout=button("Sign out","logout");
      state.draw=()=>{
        status.textContent=state.run?"Checking session…":state.message;
        login.hidden=state.kind==="in" || !!state.run;
        logout.hidden=state.kind!=="in";
        for (const el of [login,verify,logout]) el.disabled=!!state.run;
      };
      state.draw();
      if (state.run?.view && !state.run.panel && !state.run.view.isConnected) state.run.cancel();
      if (!state.run) start(plugin,state,"verify");
    }
  }];
}

function close(plugin) {
  const state=sessions.get(plugin);
  state?.run?.cancel();
  sessions.delete(plugin);
}
async function libraryPartition(plugin) {
  if (Platform?.isDesktopApp!==true) return null;
  const state=sessions.get(plugin);
  if (state?.run) throw Error("Finish the D&D Beyond account check before importing.");
  return state?.kind==="in" ? partitionFor(plugin) : null;
}
module.exports={settings,close,libraryPartition,accountPage};
