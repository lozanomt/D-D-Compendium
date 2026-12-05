"""Compile source-specific Markdown from the verified official PDF layout."""
import json, re, sys, unicodedata
from pathlib import Path
from collections import defaultdict
BASE=Path(__file__).resolve().parent
RANGES=[(5,18),(19,27),(28,82),(83,86),(87,88),(89,103),(104,175),(176,191),(192,203),(204,253),(254,343),(344,364)]
def key(s):
    return re.sub(r"[^a-z0-9]","",unicodedata.normalize("NFKD",s).lower())
def text(l):return " ".join(l[6])
def read(layout):
    return [(p,col,*line) for p,cols in enumerate(layout,1) for col,lines in enumerate(cols) for line in lines]
def match(row,lines):
    name=key(row["name"])
    candidates=[]
    for i,l in enumerate(lines):
        p,col,x,y,font,size,c=l
        lo,hi=RANGES[row["chapter"]]
        if not lo<=p<=hi+(row["chapter"]==10) or (size<11.9 and not (p==107 and "SC700" in font)):continue
        if row["chapter"] in (10,11) and size!=(18 if row["name"]=="Red Dragons" else 15):continue
        title=text(l)
        for length in (1,2,3):
            normalized=key(title)
            if normalized==name or (row["folder"].startswith("Items/") and "(" in title and title.endswith(")") and key(title.split("(")[0])==name):
                candidates.append((size,i,length))
                break
            if i+length>=len(lines):break
            nxt=lines[i+length]
            if nxt[:2]!=l[:2] or nxt[4:6]!=l[4:6] or nxt[3]-lines[i+length-1][3]>size*1.5:break
            title+=" "+text(nxt)
    if candidates:
        # Highest heading rank selects class/section headings above incidental mentions.
        return max(candidates,key=lambda v:v[0])[1:]
    return None
def identify(rows,lines):
    found={}; missing=[]
    for r in rows:
        if r["folder"] in ("Items/Weapons","Items/Armor") or r["name"].endswith(" Overview"):continue
        result=match(r,lines)
        if result:found[r["id"]]=result
        else:missing.append(r)
    return found, missing
if __name__=="__main__":
    rows=json.loads((BASE/"entity-map.json").read_text("utf8"))
    lines=read(json.loads(Path(sys.argv[1]).read_text("utf8")))
    found,missing=identify(rows,lines)
    print(len(found),"matched;",len(missing),"unmatched")
    for r in missing:print(r["chapter"],r["name"])

