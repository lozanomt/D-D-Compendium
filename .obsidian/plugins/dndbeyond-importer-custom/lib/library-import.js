"use strict";
const origin="https://www.dndbeyond.com";
const folders={
  classes:"Character Options/Classes", backgrounds:"Character Options/Backgrounds",
  species:"Character Options/Species", feats:"Character Options/Feats",
  spells:"Spells", equipment:"Items/Adventuring Gear",
  "magic-items":"Items/Magic Items", monsters:"Creatures"
};

// This function runs in the same browser partition as the account panel.
// Only use rendered links and readable rules. Never return cookies, scripts or page HTML.
function readPage(category,listing,verified,document=window.document,location=window.location,staticPage=false) {
  if (location.origin!=="https://www.dndbeyond.com") return {error:"Unexpected website"};
  const visible=el=>staticPage ? !el.closest('[hidden],[aria-hidden="true"],.hidden,.d-none') : el.getClientRects().length && getComputedStyle(el).visibility==="visible";
  const clean=s=>(s||"").replace(/\s+/g," ").trim();
  const text=el=>clean(el?.innerText);
  if (/^(just a moment|access denied|security check|attention required)/i.test(document.title))
    return {stop:"D&D Beyond requires a browser check. Verify connection before retrying."};
  const signedIn=Array.from(document.querySelectorAll("button,a,[role=menuitem]")).some(el=>
    /^(log|sign)\s*out$/i.test(clean(el.textContent)) && (!el.href || el.origin===location.origin));
  if (!signedIn && !verified) return {checkAccount:true};
  const main=document.querySelector('main,[role="main"],#content,.primary-content') || document.body;
  const path=location.pathname.replace(/\/$/,"");
  if (listing) {
    const links=new Set(),locked=new Set(),uncertain=new Set();
    const pages=new Set();
    const pageNumber=Number(new URL(location.href).searchParams.get("page") || 1);
    for (const a of main.querySelectorAll("a[href]")) {
      if (a.origin!==location.origin || !visible(a) || a.closest("nav.breadcrumbs,footer,#mega-menu-target")) continue;
      const dest=a.pathname.replace(/\/$/,"");
      if (dest===path) {
        const url=new URL(a.href);
        const page=Number(url.searchParams.get("page"));
        if (Number.isSafeInteger(page) && page>pageNumber) pages.add(page);
      } else if ((dest.startsWith(path+"/") || (category==="species" && /^\/(races|species)\//.test(dest))) && /^\/[a-z-]+\/[a-z0-9-]+$/i.test(dest) &&
                 !/\/(create|homebrew|manage|builder|new|rules|search|legacy)$/i.test(dest)) {
        links.add(dest);
        const row=a.closest("tr,.listing-row,.listing-item,.info,.row,.card,[data-locked],[data-access]");
        const denied='[data-locked="true"],[data-access="locked"],[data-has-access="false"],.is-locked,.content-locked,[aria-label="Locked" i],[title="Locked" i]';
        const unique=row && Array.from(row.querySelectorAll("a[href]")).every(link=>
          !link.pathname.startsWith(path+"/") || link.pathname.replace(/\/$/,"")===dest);
        if (a.matches(denied) || (unique && (row.matches(denied) || Array.from(row.querySelectorAll(denied)).some(visible))))
          locked.add(dest);
        else uncertain.add(dest);
      }
    }
    const filter=document.querySelector('select[name="filter-partnered-content"],select#filter-partnered-content');
    const partner=Array.from(filter?.options||[]).find(o=>/^yes$/i.test(clean(o.textContent)));
    return {links:[...links],locked:[...locked].filter(p=>!uncertain.has(p)),pages:[...pages],partner:partner?.value||"",path};
  }
  const title=Array.from(main.querySelectorAll(".class-name,.class-title,.class-details__title,h1,.page-title"))
    .find(el=>visible(el) && text(el)) || document.querySelector("h1.page-title,.page-title,h1");
  let name=clean(title?.innerText?.trim().split("\n")[0]).replace(/\s+Legacy$/i,"");
  if (category==="classes") {
    // Class pages can start with a banner or a section heading instead of an H1.
    const slug=path.split("/").pop().replace(/^\d+-/,"").replace(/-/g," ");
    const candidates=[name,document.querySelector('meta[property="og:title"]')?.content,document.title,
      ...Array.from(main.querySelectorAll("h2,h3,[role=heading]")).filter(visible).map(text)];
    name=candidates.map(s=>clean(s).split(/\s+[-|\u2013\u2014]\s+/)[0].replace(/^The\s+/i,"")
      .replace(/\s+(?:class|legacy|\(legacy\))$/i,"")).find(s=>s.toLowerCase()===slug.toLowerCase());
    const rules=main.innerText;
    if (!/\b(?:class features|core \w+ traits|hit dice|proficiencies|level 1:)\b/i.test(rules))
      return {error:"Missing class rules"};
    if (!name && slug && clean(rules).toLowerCase().includes(slug))
      name=slug.replace(/\b[a-z]/g,c=>c.toUpperCase());
  }
  if(category==="monsters" && (!name || /[<>\x60\[\]]/.test(name))){
    const statName=text(main.querySelector(".mon-stat-block__name,.mon-stat-block-2024__name,.stat-block__name"));
    if(statName) name=statName.replace(/\s+Legacy$/i,"");
  }
  if (!name || name.length>160 || /^(error|not found|page not found|access denied|just a moment|sign in)/i.test(name))
    return {error:"Missing entry title"};
  const skip='script,style,iframe,svg,button,form,nav,footer,aside,.comments,.listing-comments,.comment-list,[id*="comments"],.ad-container,.social-share,.breadcrumb,.breadcrumbs,.user-actions,.page-header,.page-title,.more-info-footer,.source-description,.image,.details-aside';
  if (Array.from(main.querySelectorAll(".marketplace-callout,.content-locked,.locked-content,[data-locked=true]")).some(visible) ||
      /(?:you (?:do not|don't) have access to this|purchase this (?:spell|monster|item|content) to|unlock this (?:spell|monster|item) to)/i.test(main.innerText.slice(0,1200)))
    return {locked:true};
  const roots=Array.from(main.querySelectorAll(
    ".mon-stat-block,.mon-stat-block-2024,.stat-block,.ddb-stat-block,.more-info-content,.details-content,.details-container-content,.class-details,.race-details,.species-details,.background-details,.feat-details,.item-details,.magic-item-details,.equipment-details,.content-description,.article-content,.compendium-content,.rules-text,.primary-content,article"
  )).filter(el=>visible(el) && !el.closest(skip));
  const lines=main.innerText.split("\n").map(clean).filter(Boolean);
  // Do not treat a subclass or a rule's book reference as the parent publication.
  const scope=category==="classes" ? lines.slice(0,Math.max(0,lines.findIndex(l=>/subclasses|class features/i.test(l)))) : lines;
  const sources=Array.from(document.querySelectorAll(".source-description,.more-info-footer,.source-info,.details-footer,.source-name,.mon-details__description-block-source,.page-heading .source,.details-source,[data-source-name]"))
    .filter(el=>visible(el) && !el.closest("nav,aside,footer,.comments,.subclass,.subclass-details"))
    .map(el=>clean(el.getAttribute("data-source-name")) || text(el))
    .filter(s=>s && s.length<175 && (category!=="classes" || scope.includes(s)));
  const citation=/^.{1,140},?\s+(?:pg\.|p\.|page)\s*\d+(?:[-\u2013]\d+)?$/i;
  const core=/^(?:Player['\u2019]s Handbook|Dungeon Master['\u2019]s Guide|Monster Manual|Basic Rules|(?:D&D )?Free Rules|SRD 5\.[\d.]+)(?: \((?:2014|2024)\))?$/i;
  const source=sources.find(s=>citation.test(s)||core.test(s)) || scope.find(s=>citation.test(s)) ||
    sources[0] || scope.find(s=>/^Source:\s+.{1,140}$/i.test(s)) || scope.find(s=>core.test(s)) || "";
  const labelsForSource=scope.flatMap((line,i)=>/^(?:source|published in|publication):?$/i.test(line)?[scope[i+1]]:[]);
  const bookLinks=Array.from(document.querySelectorAll(
    '.source a[href*="/sources/"],.source-description a,.more-info-footer a,.details-footer a,.source-info a,.mon-details__description-block-source a,.page-heading a[href*="/sources/"],a[rel="cite"]'
  )).filter(visible).map(text);
  const candidates=[...new Set([...labelsForSource,...bookLinks].filter(v=>v && v.length<120 && !/^(?:source|view|read more|D&D Beyond|page \d+)$/i.test(v)))];
  const sourceName=source || (candidates.length===1?candidates[0]:"");
  const editionText=[title?.innerText,...lines.slice(0,10),...Array.from(main.querySelectorAll(".legacy-badge,.badge-legacy,.rules-version,.version-badge")).filter(visible).map(text)].join("\n");
  const edition=/\blegacy\b|\b2014 (?:rules|edition)\b/i.test(editionText)?"2014":/\b2024 (?:rules|edition)\b/i.test(editionText)?"2024":"";
  const blocks=[];
  const fields=new Map();
  const labels=/^(Level|Casting Time|Range\/Area|Range|Components|Duration|School|Attack\/Save|Damage\/Effect|Cost|Weight|Armor Class|AC|HP|Hit Points|Speed|Initiative|Challenge|Rarity|Attunement|Size|Creature Type)$/i;
  function field(label,value) {
    if (!labels.test(label) || !value || value.length>250 || labels.test(value)) return false;
    const key=label.toLowerCase().replace("range/area","range");
    if (!fields.has(key)) fields.set(key,{label:label.replace(/Range\/Area/i,"Range"),value});
    return true;
  }
  if (category==="spells") {
    for (let i=0;i<lines.length-1;i++) {
      if (labels.test(lines[i])) field(lines[i],lines[i+1]);
      if (fields.has("damage/effect")) break;
    }
  }
  function walk(el) {
    if (el.matches(skip) || el===title) return;
    if (category==="classes" && (el.matches(".table-of-contents,.toc,.class-navigation") ||
        (el.tagName==="LI" && el.querySelectorAll('a[href^="#"]').length>=3 && /class features/i.test(text(el))))) return;
    if (el.matches("h1,h2,h3,h4,h5,h6") && /^(comments|related content|post a comment)$/i.test(text(el))) return;
    if (!visible(el) && getComputedStyle(el).display!=="contents") return;
    const tag=el.tagName;
    if (tag==="TABLE") {
      // Reserve the source columns before converting to rectangular Markdown.
      const rows=[];
      const sourceRows=Array.from(el.rows).filter(visible);
      for(const [y,row] of sourceRows.entries()){
        const out=rows[y] ||= [];
        let x=0;
        for(const cell of row.cells){
          while(out[x]!==undefined) x++;
          const width=Math.max(1,cell.colSpan||1);
          const height=cell.rowSpan===0?sourceRows.length-y:cell.rowSpan||1;
          const value=text(cell).replace(/\|/g,"\\|");
          for(let dy=0;dy<height && y+dy<sourceRows.length;dy++){
            const line=rows[y+dy] ||= [];
            for(let dx=0;dx<width;dx++) line[x+dx]=dx || (dy && cell.tagName==="TH")?"":value;
          }
          x+=width;
        }
      }
      if (!rows.length) return;
      const width=Math.max(...rows.map(r=>r.length));
      rows.splice(1,0,Array(width).fill("---"));
      blocks.push(rows.map(r=>"| "+r.concat(Array(width-r.length).fill("")).join(" | ")+" |").join("\n"));
      return;
    }
    if (/^H[1-6]$/.test(tag)) {
      const label=text(el);
      if (label && label!==name) blocks.push("### "+label);
      return;
    }
    const children=Array.from(el.children);
    if (category!=="classes" && children.length===2 && field(text(children[0]).replace(/:$/,""),text(children[1]))) return;
    if (/^(P|LI|DT|DD|BLOCKQUOTE)$/.test(tag) || !el.querySelector("div,section,article,p,ul,ol,table,h1,h2,h3,h4,h5,h6,dl")) {
      let value=text(el);
      if (!value || value===source || value===name || labels.test(value)) return;
      const lead=el.firstElementChild;
      if (lead?.matches("strong,b,em,i") && el.innerText.trim().startsWith(lead.innerText.trim())) {
        const heading=text(lead);
        if (heading.length<95 && heading.endsWith(".") && value.length>heading.length)
          value="#### "+heading.slice(0,-1)+"\n\n"+value.slice(heading.length).trim();
      }
      blocks.push((tag==="LI"?"- ":"")+value);
      return;
    }
    for (const child of el.childNodes) {
      if (child.nodeType===1) walk(child);
      else if (child.nodeType===3 && clean(child.textContent)) blocks.push(clean(child.textContent));
    }
  }
  const sections=roots.filter(el=>!roots.some(other=>other!==el && other.contains(el)));
  if (category==="classes" && main!==document.body) walk(main);
  else if (sections.length) sections.forEach(walk);
  else if (main!==document.body) walk(main);
  if (category==="spells") {
    if (!["level","casting time","range","components","duration","school"].every(k=>fields.has(k))) return {error:"Incomplete spell statistics"};
    const start=lines.findIndex(l=>/^Damage\/Effect$/i.test(l));
    const descriptionNode=main.querySelector(".more-info-content,.spell-description,.spell-details__description");
    const direct=descriptionNode && visible(descriptionNode) && text(descriptionNode).length>=25 &&
      !descriptionNode.querySelector("form,nav,.comments,.locked-content,.marketplace-callout");
    const after=lines.slice(start+2);
    const end=after.findIndex(l=>/^(Spell Tags:|Available For:|Comments\b)|, (?:pg\.|p\.|page) ?\d+/i.test(l));
    if (start<0 || end<1 || !after.slice(0,end).some(l=>l.length>=25)) {
      if(!direct) return {error:"Incomplete spell description"};
      blocks.length=0;
      walk(descriptionNode);
    } else {
    const description=after.slice(0,end);
    // Keep only the description and its tables, never repeated page statistics.
    const firstRule=blocks.findIndex(v=>v.includes(description[0]));
    if(firstRule>0) blocks.splice(0,firstRule);
    const footer=blocks.findIndex(v=>/^(Spell Tags:|Available For:|Comments\b)/i.test(v));
    if(footer>=0) blocks.splice(footer);
    if (!blocks.some(v=>v.startsWith("| ")) || !blocks.some(v=>v.includes(description[0])))
      blocks.splice(0,blocks.length,...description.map(l=>l.replace(/^(Using a Higher-Level Spell Slot|At Higher Levels|Cantrip Upgrade)\.\s*/i,"#### $1\n\n")));
    }
  }
  const body=blocks.filter(v=>!/^When posting, please be sure that the content of your post does not violate our Terms of Service\.?$/i.test(v)).join("\n\n");
  if (category==="classes" && (body.length<300 || !/class features|hit dice|proficiencies|level 1:/i.test(body)))
    return {error:"Incomplete class rules"};
  if (category==="monsters" && (!(/Armor Class|\bAC\b/i.test(body)||fields.has("ac")||fields.has("armor class")) ||
      !(/Hit Points|\bHP\b/i.test(body)||fields.has("hp")||fields.has("hit points"))))
    return {error:"Missing monster statistics"};
  if (!blocks.some(v=>v.length>=20 && !v.startsWith("#")) && fields.size<2) return {error:"No readable rules found"};
  if (!body || body.length>500000 || /(?:unlock this spell|purchase this content|you do not have access|please (?:log|sign) in to view|enable javascript to continue|unlock to view)/i.test(body))
    return {error:"Missing or incomplete rules"};
  const values=Array.from(fields.values(),({label,value})=>"**"+label+":** "+value);
  return {name,sourceName,edition,body:[...values,body].join("\n\n")};
}

function sameEntry(requested,actual) {
  const match=path=>path.match(/^\/([a-z-]+)\/(\d+)(?:-[a-z0-9-]+)?$/i);
  const a=match(requested),b=match(actual);
  return !!(a && b && a[1]===b[1] && a[2]===b[2]);
}

// A public entry URL may redirect to its specific source product. Accept only
// a source SKU and a publication title on the official marketplace.
function marketplaceBook(url,title,heading) {
  if (url.origin!=="https://marketplace.dndbeyond.com" ||
      !/^\/category\/SRC-[A-Z0-9-]+\/?$/i.test(url.pathname)) return "";
  const match=title.trim().match(/^(.{2,160}?)\s+[-|\u2013\u2014]\s+(?:Shop|Marketplace)\s+D&D Beyond$/i);
  if(!match) return "";
  const book=match[1].trim();
  if(heading && heading.trim().toLowerCase()!==book.toLowerCase()) return "";
  return /\bbundle\b|^D&D Beyond$|^marketplace$|^access denied$/i.test(book)?"":book;
}

// Run inside the signed-in listing view. A template keeps fetched markup inert:
// no script execution, image requests, or insertion into the active page.
async function lightweight(url,category,parse) {
  const dest=new URL(url);
  if (location.origin!=="https://www.dndbeyond.com" || dest.origin!==location.origin) return null;
  const response=await fetch(url,{credentials:"same-origin",mode:"same-origin",redirect:"manual",
    signal:AbortSignal.timeout(16000),headers:{Accept:"text/html"}});
  if ([429,503,502,504].includes(response.status))
    return {throttle:response.status,after:response.headers.get("Retry-After")};
  if (response.status===403) return {stop:"D&D Beyond returned HTTP 403. Import paused."};
  if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) return null;
  const template=document.createElement("template");
  template.innerHTML=await response.text();
  const root=template.content;
  if (/just a moment|access denied|security check|attention required/i.test(root.querySelector("title")?.textContent||""))
    return {stop:"D&D Beyond requires a browser check."};
  if (!Array.from(root.querySelectorAll("button,a,[role=menuitem]")).some(el=>/^(sign|log)\s*out$/i.test(el.textContent.trim()))) return null;
  const main=root.querySelector('main,[role="main"],#content,.primary-content');
  if (!main || !main.querySelector("h1,.page-title") ||
      main.querySelector('[data-locked=true],.locked-content,.content-locked,.marketplace-callout,[aria-busy=true],.skeleton')) return null;
  for(const el of root.querySelectorAll("script,style,template,noscript,iframe,svg,[hidden],[aria-hidden=true],.d-none,.hidden,[style]")) {
    if (!el.hasAttribute("style") || el.matches("script,style,template,noscript,iframe,svg,[hidden],[aria-hidden=true],.d-none,.hidden") ||
        /display:\s*none|visibility:\s*hidden/i.test(el.getAttribute("style"))) el.remove();
  }
  // Detached nodes lack layout. Preserve block boundaries for the common rules parser.
  for(const el of root.querySelectorAll("div,p,br,li,section,dt,dd,h1,h2,h3,h4,h5,h6,tr,td,th")) {
    el.before("\n");el.after("\n");
  }
  for(const el of root.querySelectorAll("*")) Object.defineProperty(el,"innerText",{get(){return this.textContent.trim();}});
  const entry=parse(category,false,true,root,dest,true);
  if (entry.stop) return entry;
  if (!entry.body || !entry.sourceName || !entry.name || entry.body.length<50) return null;
  if (category==="monsters" && !main.querySelector(".mon-stat-block,.mon-stat-block-2024,.stat-block,.ddb-stat-block")) return null;
  if (category!=="monsters" && !main.querySelector(".more-info-content,.details-content,.details-container-content,.rules-text,.content-description,.item-details,.magic-item-details,.feat-details,.background-details")) return null;
  return entry;
}

function browser(plugin,partition,signal,accountPage,verify) {
  const doc=plugin.app.workspace.containerEl.ownerDocument;
  const view=doc.createElement("webview");
  view.setAttribute("partition",partition);
  view.setAttribute("webpreferences","sandbox=yes,contextIsolation=yes,nodeIntegration=no");
  view.setAttribute("aria-hidden","true");
  view.style.cssText="position:fixed;left:-2200px;width:1440px;height:900px;pointer-events:none";
  let pending;
  function settle(error,result) {
    if (!pending) return;
    const task=pending;
    pending=null;
    clearTimeout(task.timeout);
    if (error) task.reject(error);
    else task.resolve(result);
  }
  const cancel=()=>{settle(Error("Import stopped."));view.remove();};
  signal.addEventListener("abort",cancel);
  view.addEventListener("did-navigate",e=>{if(pending) pending.status=e.httpResponseCode;});
  view.addEventListener("render-process-gone",()=>settle(Error("D&D Beyond browser closed.")));
  view.addEventListener("did-fail-load",e=>{
    if(e.isMainFrame && e.errorCode!==-3) settle(Error("D&D Beyond failed to load. Retry the import."));
  });
  view.addEventListener("did-finish-load",async()=>{
    const task=pending;
    if (!task) return;
    try {
      const url=new URL(view.getURL());
      if (url.href==="about:blank") return;
      if ([429,502,503,504].includes(task.status)) return settle(null,{throttle:task.status});
      if(task.category==="publication"){
        if(task.status!==200 || url.origin!=="https://marketplace.dndbeyond.com")
          return settle(null,{book:""});
        const metadata=await view.executeJavaScript("({url:location.href,title:document.title,heading:document.querySelector('main h1,h1')?.innerText||''})");
        if(task!==pending) return;
        return settle(null,{book:metadata.url===url.href?marketplaceBook(url,metadata.title,metadata.heading):""});
      }
      const login=/^\/(?:login|sign-in|signin|auth)(?:\/|$)/i.test(url.pathname);
      if (task.category==="account" && (url.origin!==origin || login))
        throw Error("Account verification redirected. Select Verify connection.");
      if (url.origin!==origin || login) {
        if (!task.listing && url.origin==="https://marketplace.dndbeyond.com" && !login && task.status<500)
          return settle(null,{locked:true});
        // A redirect describes this page, not necessarily the account. Never parse the destination.
        return settle(null,{redirect:login?"Sign-in redirect":"Unexpected redirect to "+url.hostname});
      }
      if (task.status===401 && task.category!=="account") return settle(null,{redirect:"HTTP 401"});
      if (task.status===403 || task.status===401 || task.status>=500) throw Error("D&D Beyond returned HTTP "+task.status+". Import paused.");
      if (task.status!==200) return settle(null,{error:"HTTP "+task.status});
      const path=url.pathname.replace(/\/$/,"");
      const expected=new URL(task.url);
      const sameId=!task.listing && sameEntry(expected.pathname,path);
      if (!task.listing && /^\/marketplace(?:\/|$)/i.test(path)) return settle(null,{locked:true});
      if (!sameId && path!==expected.pathname && !(task.category==="species" && path.replace(/^\/races/,"/species")===expected.pathname.replace(/^\/races/,"/species")))
        return settle(null,{error:"Unexpected destination "+path.slice(0,150)});
      if (task.listing && (url.searchParams.get("page")||"1")!==(expected.searchParams.get("page")||"1"))
        return settle(null,{error:"Pagination redirected"});
      if (task.category==="account") {
        const inspect=()=>view.executeJavaScript("("+accountPage.toString()+")(false)");
        let account=await inspect();
        if (!account && task===pending) {
          await new Promise(resolve=>setTimeout(resolve,1000));
          if (task!==pending) return;
          account=await inspect();
        }
        if (task!==pending) return;
        if (!account || view.getURL()!==url.href) throw Error("Account check failed. Select Verify connection.");
        return settle(null,{verified:true,name:account.name});
      }
      const inspect=verified=>view.executeJavaScript("("+readPage.toString()+")("+JSON.stringify(task.category)+","+task.listing+","+verified+")");
      let result=await inspect(false);
      if (result.checkAccount && task===pending) {
        clearTimeout(task.timeout);
        await verify();
        if(task===pending) task.timeout=setTimeout(()=>settle(Error("Page verification timed out.")),45000);
        if (task!==pending) return;
        if (view.getURL()!==url.href) throw Error("Page changed during verification.");
        result=await inspect(true);
      }
      if ((result.stop || result.error || (task.listing && !result.links?.length)) && task===pending) {
        await new Promise(resolve=>setTimeout(resolve,1200));
        if (task!==pending) return;
        result=await inspect(true);
      }
      if (task!==pending) return;
      if (view.getURL()!==url.href) throw Error("Page changed during import.");
      if (result.stop) throw Error(result.stop);
      settle(null,result);
    } catch(error) {if (task===pending) settle(error);}
  });
  doc.body.appendChild(view);
  return {
    async quick(url,category) {
      if(signal.aborted) throw Error("Import stopped.");
      const script="("+lightweight.toString()+")("+JSON.stringify(url)+","+JSON.stringify(category)+",("+readPage.toString()+"))";
      try {return await view.executeJavaScript(script);}
      catch {return null;}
    },
    async load(url,category,listing) {
      if (signal.aborted) throw Error("Import stopped.");
      if (typeof view.executeJavaScript!=="function") throw Error("Embedded browsing unavailable.");
      return new Promise((resolve,reject)=>{
        pending={url,category,listing,resolve,reject,timeout:setTimeout(()=>settle(Error("D&D Beyond timed out. Retry the import.")),45000)};
        if(view.src===url && view.getURL()===url) view.reload();
        else view.src=url;
      });
    },
    close() {
      signal.removeEventListener("abort",cancel);
      cancel();
    }
  };
}

function wait(ms,signal) {
  return new Promise((resolve,reject)=>{
    if(signal.aborted) return reject(Error("Import stopped."));
    const cancel=()=>{clearTimeout(timer);reject(Error("Import stopped."));};
    const timer=setTimeout(()=>{signal.removeEventListener("abort",cancel);resolve();},ms);
    signal.addEventListener("abort",cancel,{once:true});
  });
}

// All workers share a start-time gate, including retries and browser fallbacks.
function limiter(signal,report) {
  let delay=550,next=0,gate=Promise.resolve();
  return async request=>{
    for(let attempt=0;attempt<3;attempt++){
      gate=gate.then(async()=>{
        while(next>Date.now()) await wait(next-Date.now(),signal);
        if(signal.aborted) throw Error("Import stopped.");
        next=Date.now()+delay;
      });
      await gate;
      const start=Date.now();
      const page=await request();
      if(page?.stop) throw Error(page.stop);
      if(!page?.throttle){
        delay=Math.min(2500,Math.max(350,Date.now()-start>4000?delay+250:delay-20));
        return page;
      }
      delay=Math.min(5000,delay*2);
      const header=page.after;
      const retry=header && (/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now());
      const pause=Math.max(retry||0,(page.throttle===429?30000:5000)*2**attempt);
      next=Math.max(next,Date.now()+pause);
      if(attempt===2 || pause>300000) throw Error("HTTP "+page.throttle+". Retry in "+Math.ceil(pause/1000)+" seconds or later.");
      report("HTTP "+page.throttle+". Waiting "+Math.ceil(pause/1000)+" seconds before retrying.");
    }
  };
}

// Save only discovery routes and successful destinations, never account credentials or rules.
async function checkpoint(plugin,partition,name,result) {
  const state={done:new Map(),pages:new Map(),flush(){},clear(){}};
  if(!name) {
    result.issues.push("Account name unavailable. Automatic resume disabled for this run.");
    return state;
  }
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(partition+"|"+name+"|"+plugin.manifest.version));
  const key="dndcustom-progress-"+Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
  let changes=0;
  try {
    const storage=plugin.app.workspace.containerEl.ownerDocument.defaultView.localStorage;
    const previous=JSON.parse(storage.getItem(key)||"null");
    if(previous && Date.now()-previous.time<86400000) {
      state.done=new Map(previous.done);
      state.pages=new Map(previous.pages);
    }
    state.clear=()=>storage.removeItem(key);
    state.flush=(force=false)=>{
      if(!force && ++changes<12) return;
      changes=0;
      try {storage.setItem(key,JSON.stringify({time:Date.now(),done:[...state.done],pages:[...state.pages]}));}
      catch {state.flush=()=>{};state.clear();result.issues.push("Progress storage full. Automatic resume unavailable.");}
    };
  } catch {result.issues.push("Could not access saved progress. Starting a new scan.");}
  return state;
}

async function scan(load,save,report,signal,result,state={done:new Map(),pages:new Map(),flush(){}},exists=()=>true) {
  const seen=new Set();
  let writes=Promise.resolve(),failure;
  result.resumed=0;
  for (const [category,folder] of Object.entries(folders)) {
    const targeted=state.targets?.filter(path=>path.startsWith("/"+category+"/") || category==="species" && path.startsWith("/races/"));
    if(targeted && !targeted.length) continue;
    const pages=new Set(targeted?[]:["/"+category]);
    const links=new Map();
    const allowed=new RegExp("^/"+(category==="species"?"(?:races|species)":category)+"/[a-z0-9-]+$","i");
    for (const target of targeted||[]) {
      if(!allowed.test(target)) throw Error("Invalid review path");
      links.set(target,false);
    }
    for (const route of pages) {
      if (signal.aborted) return;
      report("Discovering "+category+" - "+links.size+" entries found");
      const listing=state.pages.get(route) || await load(origin+route,category,true,0);
      if (listing.error || !listing.links?.length) {
        result.issues.push(route+" - "+(listing.error || "No visible entries"));
        continue;
      }
      const base=listing.path || "/"+category;
      if(base!=="/"+category && !(category==="species" && base==="/races")) throw Error("Invalid listing destination.");
      const locked=new Set(listing.locked||[]);
      for (const path of listing.links) {
        if (allowed.test(path)) links.set(path,links.get(path)!==false && locked.has(path));
      }
      const filter=new URL(origin+route).searchParams.get("filter-partnered-content");
      if (!filter && listing.partner && /^[a-z0-9_-]+$/i.test(listing.partner))
        pages.add(base+"?filter-partnered-content="+listing.partner);
      const last=Math.max(1,...listing.pages);
      if (last>10000) throw Error("Unexpected number of listing pages.");
      for (let i=2;i<=last;i++) pages.add(base+"?"+(filter?"filter-partnered-content="+filter+"&":"")+"page="+i);
      if(!state.pages.has(route)){state.pages.set(route,listing);state.flush();}
    }
    const jobs=[];
    for(const [path,locked] of links){
      if(seen.has(path)) continue;
      seen.add(path);
      const previous=state.done.get(path);
      if(locked || previous==="locked"){result.locked++;continue;}
      if(previous && exists(previous)){result.resumed++;continue;}
      jobs.push(path);
    }
    let cursor=0,finished=0;
    async function worker(slot){
      while(!signal.aborted && !failure && cursor<jobs.length){
        const path=jobs[cursor++];
        report(category+" - "+finished+"/"+jobs.length+" processed, "+result.locked+" locked, "+result.resumed+" resumed");
        const data=await load(origin+path,category,false,slot);
        if(signal.aborted || failure) return;
        if(data.locked) {state.done.set(path,"locked");result.locked++;}
        else if(data.error) result.issues.push(path+" - "+data.error);
        else {
          writes=writes.then(async()=>{
            if(signal.aborted || failure) return;
            try {
              const file=await save({...data,category,folder,path,url:origin+path});
              if(file) state.done.set(path,file);
            } catch(error){result.issues.push(path+" - "+error.message);}
          });
          await writes;
        }
        result.checked?.add(path);
        finished++;
        state.flush();
      }
    }
    await Promise.all([0,1].map(slot=>worker(slot).catch(error=>{failure ||= error;})));
    if(failure) throw failure;
    state.flush(true);
  }
}

async function importLibrary(plugin,partition,save,report,signal,result,accountPage,targets) {
  const request=limiter(signal,report);
  let verifiedUntil=0,checking,accountName,state,complete=false;
  async function verify(force=false) {
    if (!force && Date.now()<verifiedUntil) return;
    if(checking) return checking;
    checking=(async()=>{
      const check=browser(plugin,partition,signal,accountPage);
      try {
        const status=await request(()=>check.load(origin+"/account/licenses","account",true));
        if (!status.verified) throw Error(status.error || "Account verification failed.");
        if(accountName && status.name!==accountName) throw Error("D&D Beyond account changed. Restart the import.");
        accountName=status.name;
        verifiedUntil=Date.now()+60000;
      } finally {check.close();}
    })();
    try {await checking;} finally {checking=null;}
  }
  const readers=new Map(),misses=new Map();
  function reader(slot){
    if(!readers.has(slot)) readers.set(slot,browser(plugin,partition,signal,accountPage,verify));
    return readers.get(slot);
  }
  const publicPartition="dndcustom-publication-"+crypto.randomUUID();
  async function attribute(page,url,slot){
    if(!page?.body || page.sourceName && page.sourceName!=="D&D Beyond") return page;
    const key="publication-"+slot;
    if(!readers.has(key)) readers.set(key,browser(plugin,publicPartition,signal));
    const lookup=await request(async()=>{
      try {return await readers.get(key).load(url,"publication",false);}
      catch(error){
        if(signal.aborted) throw error;
        return {book:""};
      }
    });
    if(lookup.book) page.sourceName=lookup.book;
    return page;
  }
  const saveProgress=()=>state?.flush(true);
  let hostReady=false;
  result.fast=0;
  try {
    await verify(true);
    state=targets?{targets,done:new Map(),pages:new Map(),flush(){},clear(){}}:await checkpoint(plugin,partition,accountName,result);
    signal.addEventListener("abort",saveProgress,{once:true});
    if(state.pages.size) {
      report("Resuming saved discovery and import progress.");
      // Restore a same-origin fetch host even when all listing pages are cached.
      const home=await request(()=>reader("listing").load(origin+"/classes","classes",true));
      hostReady=!!home.links;
      if(home.redirect) throw Error("Could not restore the signed-in listing. Verify connection.");
    }
    await scan(async(url,category,listing,slot)=>{
      try {
        if(signal.aborted) throw Error("Import stopped.");
        const key=listing?"listing":slot;
        if(!listing && category!=="classes" && hostReady && (misses.get(category)||0)<3){
          const data=await request(()=>reader("listing").quick(url,category));
          if(data?.body){misses.set(category,0);result.fast++;return await attribute(data,url,slot);}
          misses.set(category,(misses.get(category)||0)+1);
        }
        const full=()=>request(()=>reader(key).load(url,category,listing));
        const page=await full();
        if(listing) hostReady=!!page.links;
        if(!page.redirect) return await attribute(page,url,slot);
        reader(key).close();
        readers.delete(key);
        await verify(true);
        if(page.redirect.startsWith("Unexpected redirect")) return {error:page.redirect};
        const retry=await full();
        if(listing) hostReady=!!retry.links;
        return retry.redirect?{error:retry.redirect+" after account verification"}:await attribute(retry,url,slot);
      } catch(error){throw Error(new URL(url).pathname+" - "+error.message);}
    },save,report,signal,result,state,path=>plugin.app.vault.getAbstractFileByPath(path)?.extension==="md");
    complete=!signal.aborted;
  } finally {
    signal.removeEventListener("abort",saveProgress);
    for(const view of readers.values()) view.close();
    if(state){
      if(complete) state.clear();
      else state.flush(true);
    }
  }
}
module.exports={importLibrary,scan,limiter,checkpoint,readPage,sameEntry,marketplaceBook};
