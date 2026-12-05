"""Build cards and searchable tables from the publisher PDF."""
import hashlib, json, re, sys
from pathlib import Path
from collections import defaultdict
import pdfplumber
from functools import lru_cache
from compile_official import BASE, RANGES, identify, key, text
from official_layout import PDF_HASH

def ordered(layout,wide):
    result=[]
    for n,cols in enumerate(layout,1):
        start=-1
        for a,b,rows in wide.get(str(n),[]):
            for col,items in enumerate(cols):
                result.extend((n,col,*l) for l in items if start<l[1]<a)
            result.extend((n,2,*l) for l in rows)
            start=b
        for col,items in enumerate(cols):
            result.extend((n,col,*l) for l in items if l[1]>start)
    return result

def mdtable(headers,rows):
    def line(cells):return "| "+" | ".join(s.replace("|","\\|") for s in cells)+" |"
    return "\n".join([line(headers),line(["---"]*len(headers)),*(line(r) for r in rows)])

def equip(lines):
    result={}
    for page,headers in [(91,["Name","Damage","Properties","Mastery","Weight","Cost"]),(92,["Armor","Armor Class","Strength","Stealth","Weight","Cost"])]:
        group="";prev=None
        for l in lines:
            if l[0]!=page or l[1]!=2:continue
            cells=l[6]
            if len(cells)==1 and ("Weapons" in cells[0] or "Armor (" in cells[0] or cells[0].startswith("Shield")):
                group=cells[0];prev=None
            elif len(cells)==6 and re.search(r"\b[CGSP]P$",cells[-1]):
                prev=cells[:];result[key(prev[0])]=(group,headers,prev,page)
            elif prev and l[2]>180 and len(cells)==1:prev[2]+=" "+cells[0]
    return result

def running_text(a,b):
    if a.endswith("-") and b[:1].islower():
        # PDF line-end hyphens in a compound must survive reflow.
        token=a.split()[-1].lower()
        keep="-" in token[:-1] or token[:-1] in {"one","two","three","four","half","non","self","well","ill","high","low","short","long"}
        return (a if keep else a[:-1])+b
    return a+" "+b

class Formatter:
    def __init__(self,pdf):
        self.pdf=pdfplumber.open(pdf)

    @lru_cache(maxsize=2)
    def glyphs(self,page):
        source=self.pdf.pages[page-1]
        chars=[(source.height-c["matrix"][5],c["x0"],c["x1"],c["text"])
               for c in source.chars if c["text"].strip()]
        source.close()
        return chars

    def table(self,group):
        page,col=group[0][:2]
        chars=self.glyphs(page)
        rows=[]
        for line in group:
            baseline=line[3]
            glyphs=sorted((x,end,t) for y,x,end,t in chars if baseline-.06<=y<=baseline+3.16
                          and (col==2 or (x>=297)==bool(col)))
            cells=[]
            last=None
            for x,end,t in glyphs:
                if last is None or x-last>5:
                    cells.append([x,t])
                else:
                    cells[-1][1]+=(" " if x-last>.9 else "")+t
                last=end
            if cells:rows.append(cells)
        if not rows:return ""
        headers=rows[0]
        if len(headers)>1 and len(rows)>1:
            starts=[x for x,t in headers]
            data=[]
            for row in rows[1:]:
                values=[""]*len(headers)
                for x,t in row:
                    index=min(range(len(starts)),key=lambda i:abs(starts[i]-x))
                    if abs(starts[index]-x)>12 or values[index]:break
                    values[index]=t
                else:
                    if values[0] or not data:data.append(values)
                    else:
                        for i,t in enumerate(values):
                            if t:data[-1][i]=running_text(data[-1][i],t).strip()
                    continue
                break
            else:return mdtable([t for x,t in headers],data)
        # Preserve irregular and multi-level printed columns as selectable aligned text.
        left=min(x for row in rows for x,t in row)
        result=[]
        for row in rows:
            line=""
            for x,t in row:
                line=line.ljust(max(len(line)+int(bool(line)),round((x-left)/4)))+t
            result.append(line)
        return "```text\n"+"\n".join(result)+"\n```"

    def blocks(self,lines):
        blocks=[];para="";prev=None;i=0
        def flush():
            nonlocal para
            if para:blocks.append(para);para=""
        while i<len(lines):
            l=lines[i];p,col,x,y,font,size,cells=l;t=text(l)
            field=re.match(r"^(Ability Scores|Skill Proficiencies|Tool Proficiency|Creature Type|Size|Speed|Feat|Equipment|Casting Time|Range|Components?|Duration|Ability|Utilize|Craft|Weight):\s*(.*)",t)
            if not field and ("Optima" in font or font.startswith("GillSans")):
                field=re.match(r"^(AC|HP|Speed|Skills|Senses|Languages|CR|Resistances|Immunities|Vulnerabilities|Gear|Saving Throws)\s+(.*)",t)
            if size==6 and "MOD" in t:
                group=lines[i+1:i+3];stats=[]
                for g in group:
                    stats+=re.findall(r"\b(Str|Dex|Con|Int|Wis|Cha)\s*(\d+)\s+([+−–-]?\d+)\s+([+−–-]?\d+)",text(g),re.I)
                if len(stats)==6:
                    flush();blocks.append(mdtable(["Ability","Score","Modifier","Save"],[[a.upper(),b,c,d] for a,b,c,d in stats]));i+=3;prev=None;continue
            tablefont=lambda v: "GillSans" in v[4] and v[5]<=10.6
            if tablefont(l) and not field:
                j=i+1
                while j<len(lines) and lines[j][:2]==l[:2] and tablefont(lines[j]) and lines[j][3]-lines[j-1][3]<=21 and not re.match(r"^(Casting Time|Range|Duration|Components|Ability|Utilize|Craft):",text(lines[j])):j+=1
                group=lines[i:j]
                if (any(len(g[6])>1 for g in group) or col==2) and len(group)>=2:
                    flush()
                    if size==10.5 and len(cells)==1:
                        blocks.append("#### "+t);group=group[1:]
                    blocks.append(self.table(group));i=j;prev=None;continue
            if size>=11.9:
                flush();blocks.append("### "+t)
            elif t.startswith("•"):
                flush();para="- "+t[1:].strip()
            elif field:
                flush();para="**"+field[1]+":** "+field[2].lstrip(": ")
                if field[1]=="AC" and " Initiative " in para:
                    ac,initiative=para.split(" Initiative ",1)
                    blocks.append(ac);para="**Initiative:** "+initiative
            elif "Italic" in font and (prev is None or i==0) and size<=10 and not t.endswith("-"):
                flush();para=t
            else:
                new=not prev or (prev[:2]==l[:2] and (y-prev[3]>14.4 or (x-prev[2]>5 and font.startswith("Cambria") and para.endswith((".","!","?")))))
                if new:flush()
                para=running_text(para,t) if para else t
            prev=l;i+=1
        flush()
        return "\n\n".join(blocks)

def generate(pdf,layout,wide,out):
    if hashlib.sha256(pdf.read_bytes()).hexdigest()!=PDF_HASH:raise ValueError("Unverified PDF")
    rows=json.loads((BASE/"entity-map.json").read_text("utf8"))
    lines=ordered(layout,wide)
    loc,missing=identify(rows,lines)
    if missing:raise ValueError([r["name"] for r in missing])
    weapons=equip(lines)
    fmt=Formatter(pdf);owned=set();records=[]
    starts=set(i for i,k in loc.values())
    for r in rows:
        if r["id"] not in loc:continue
        i,length=loc[r["id"]];start=i+length;end=start
        while end<len(lines):
            l=lines[end]
            if end in starts or (l[5]>=26 and end>start):break
            if r["chapter"] in [0,1,2,3,4,5,8] and l[4]=="GillSans-SemiBold" and l[5]>=lines[i][5]:break
            if r["chapter"] in [10,11] and l[5]>=15:break
            end+=1
        owned.update(range(i,end))
        section=lines[start:end]
        body=fmt.blocks(section)
        if r["name"]=="Red Dragons":
            body="\n\n".join("[["+t+"]]" for t in ["Red Dragon Wyrmling","Young Red Dragon","Adult Red Dragon","Ancient Red Dragon"])
        header=" ".join(text(l) for l in lines[i:start])
        if r["chapter"]==5 and "(" in header:
            body="**Cost:** "+header.split("(",1)[1].rstrip(")")+"\n\n"+body
            weights=[l[6][1] for l in lines if l[0]==95 and len(l[6])==3
                     and key(l[6][0])==key(r["name"]) and "lb." in l[6][1]]
            if len(weights)==1:
                body="**Weight:** "+weights[0]+"\n\n"+body
                r=dict(r,additionalPage=95)
        records.append(dict(r,body=body,first=lines[i][0],last=lines[max(i,end-1)][0]))
    for r in rows:
        if r["id"] in loc:continue
        if r["name"].endswith(" Overview"):
            lo,hi=RANGES[r["chapter"]]
            section=[l for i,l in enumerate(lines) if lo<=l[0]<=hi and i not in owned]
            body=fmt.blocks(section);first,last=section[0][0],section[-1][0]
        else:
            group,headers,cells,first=weapons[key(r["name"])];last=first
            body="*"+group+"*\n\n"+mdtable(headers,[cells])
        records.append(dict(r,body=body,first=first,last=last))
    assert len(records)==len(rows) and all(r["body"].strip() for r in records)
    out.mkdir(exist_ok=True,parents=True)
    for chapter in range(12):
        (out/f"chapter-{chapter+1:02}.json").write_text(json.dumps([r for r in records if r["chapter"]==chapter],ensure_ascii=False,indent=1)+"\n",encoding="utf8")
    fmt.pdf.close()
    print(len(records),"official cards")
if __name__=="__main__":
    generate(Path(sys.argv[1]),json.loads(Path(sys.argv[2]).read_text("utf8")),json.loads(Path(sys.argv[3]).read_text("utf8")),Path(sys.argv[4]))

