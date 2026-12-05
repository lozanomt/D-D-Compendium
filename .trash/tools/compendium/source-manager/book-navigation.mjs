import { id } from "../src/validation.ts";

const key = text => text.normalize("NFKC").replace(/[’‘]/g,"'").toLowerCase().trim();

// Use version IDs as Obsidian block anchors: identical printed headings and
// alternate editions can each retain a distinct, stable destination.
export function sourceNavigation(text, src, records, aliases) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const headings = new Map(), present = new Set(), pageEnds = new Map();
  let fence=null;
  for (const match of text.matchAll(/^([^\r\n]+)(?:\r?\n|$)/gm)) {
    const line=match[1], delim=line.match(/^ {0,3}(\x60{3,}|~{3,})/);
    if(delim){
      if(!fence)fence=delim[1];
      else if(delim[1].startsWith(fence))fence=null;
      continue;
    }
    if(fence)continue;
    if(line.startsWith("[["+src.pdfPath+"#page=")){
      const citation=line.match(/#page=(\d+)\|PDF p\. \d+\]\]$/);
      if(citation)pageEnds.set(Number(citation[1]),match.index);
    }
    const anchor=line.match(/ \^(version-[a-f0-9]+)$/);
    if(anchor)present.add(anchor[1]);
    const heading=line.match(/^#{2,6}\s+(.+?)\s*$/);
    if(!heading)continue;
    const name=key(heading[1].replace(/\s+\((?:[\d,½]+ [CGESP]P|Varies)\)$/i,"").replace(/\s+\\?\[(?:Action|Condition)\\?\]$/i,""));
    if(!headings.has(name))headings.set(name,[]);
    headings.get(name).push(match.index+match[0].length);
  }
  const changes=new Map(), appendix=[];
  for(const r of records){
    const anchor=id("version",aliases[r.entity_id]??r.entity_id,src.sourceId);
    if(present.has(anchor))continue;
    const pages=[...new Set(r.source_pages??[])].filter(n=>Number.isInteger(n)&&n>0).sort((a,b)=>a-b);
    if(!pages.length || !r.source_heading || /[[\]|#\r\n]/.test(r.entity+r.source_heading))continue;
    const citation=pages.map(p=>"[["+src.pdfPath+"#page="+p+"|p. "+p+"]]").join(", ");
    const link="[["+r.entity.replace(/\.md$/i,"")+"|"+r.source_heading+"]]";
    const places=headings.get(key(r.source_heading));
    const pos=places?.length===1 ? places[0] : pageEnds.get(pages[0]);
    if(pos!==undefined){
      changes.set(pos,(changes.get(pos)??"")+nl+link+" · "+citation+" ^"+anchor+nl+nl);
    } else appendix.push(link+" · "+citation+" ^"+anchor);
    present.add(anchor);
  }
  for(const [pos,body] of [...changes].sort((a,b)=>b[0]-a[0]))text=text.slice(0,pos)+body+text.slice(pos);
  if(appendix.length){
    const heading="## Entry references";
    text+=nl+(text.includes(nl+heading+nl)?"":heading+nl+nl)+appendix.join(nl+nl)+nl;
  }
  return text;
}
