// Require agreement between the source inventory and the canonical note identity.
export function bookTargets(records, entities, aliases, planned = {}) {
  const byId = new Map();
  for (const {entityId, markdownPath} of entities) {
    if (!byId.has(entityId)) byId.set(entityId,markdownPath);
    else if (byId.get(entityId)!==markdownPath) byId.set(entityId,null);
  }
  const names = new Map();
  for (const r of records) {
    const id = aliases[r.entity_id] ?? r.entity_id;
    const dest = r.entity?.replace(/\.md$/i, "");
    const name = r.source_heading?.trim();
    if (!name || !dest?.startsWith("Compendium/") || /[[\]|#\r\n^\\]/.test(dest + name)) continue;
    const sameFile = (byId.has(id) ? byId.get(id) : planned[id]?.path) === dest + ".md";
    const key = name.toLowerCase();
    const target = sameFile ? dest : null;
    names.set(key, names.has(key) && names.get(key) !== target ? null : target);
  }
  return names;
}

const escapeRE = s => s.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
const protectedSpan = /(!?\[\[[^\n]*?\]\]|!?\[(?:\\.|[^\]\\])*\]\((?:\\.|[^()\n]|\([^()\n]*\))*\)|!?\[[^\]\n]*\]\[[^\]\n]*\]|(\x60+)[^\n]*?\2|https?:\/\/[^\s<>]+|<!--[\s\S]*?-->|<[^>\n]+>)/gi;
export function linkBookMentions(text, targets) {
  if (!targets.size) return text;
  const titles = [...targets.keys()].sort((a,b) => b.length-a.length || (a<b ? -1 : a>b ? 1 : 0));
  const pattern = new RegExp("(?<![\\p{L}\\p{N}_-])(?:"+titles.map(escapeRE).join("|")+")(?![\\p{L}\\p{N}_-])","giu");
  // These titles also occur frequently as ordinary English verbs or nouns.
  const ordinary = new Set("action aid alarm ally attack bane bat block cast cat charm club cover dart dash dead dodge fear fly gate gear grapple harm heal help hide hit hold jump light mark net push range rat ring save search shield size sleep slow spell staff study target time use wall web wish".split(" "));
  let yaml=false, fence=null, comment=false;
  return text.replace(/[^\r\n]+/g,(line,pos)=>{
    if(pos===0 && /^\uFEFF?---\s*$/.test(line)){yaml=true;return line;}
    if(yaml){if(/^---\s*$/.test(line))yaml=false;return line;}
    const delim=line.match(/^ {0,3}(\x60{3,}|~{3,})/);
    if(delim && !comment){
      if(!fence)fence=delim[1];
      else if(delim[1][0]===fence[0] && delim[1].length>=fence.length)fence=null;
      return line;
    }
    if(fence || /^ {0,3}#{1,6}\s|^ {4}\S|^\s*\[[^\]]+\]:/.test(line))return line;
    let offset=0;
    if(comment){
      const close=line.indexOf("-->");
      if(close<0)return line;
      offset=close+3;comment=false;
    }
    const begin=line.lastIndexOf("<!--");
    const end=begin>=offset && begin>line.lastIndexOf("-->") ? begin : line.length;
    if(end<line.length)comment=true;
    const table=/^\s*\|/.test(line);
    const replace = s => s.replace(pattern, (label,index)=>{
      const key=label.toLowerCase(), dest=targets.get(key);
      if(!dest || (label===key && ordinary.has(key) && !/\bcast(?:s|ing)?\s+$/i.test(s.slice(0,index))))return label;
      return "[["+dest+(table?"\\|":"|")+label+"]]";
    });
    const segment=line.slice(offset,end);
    let result="", last=0;
    for(const m of segment.matchAll(protectedSpan)){
      result+=replace(segment.slice(last,m.index))+m[0];last=m.index+m[0].length;
    }
    return line.slice(0,offset)+result+replace(segment.slice(last))+line.slice(end);
  });
}
