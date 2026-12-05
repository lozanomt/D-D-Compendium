"""Read the complete PDF. This worker deliberately has no vault or manifest input."""
import base64
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path
import pdfplumber
from pypdf import PdfReader
from scan_text import scanned_pages, recognize, reading_rows


def key(text):
    return unicodedata.normalize("NFKC", text).replace("’", "'").casefold().strip()


def bookmarks(reader):
    result = {}
    def visit(items, parents):
        previous = ""
        for item in items:
            if isinstance(item, list):
                visit(item, parents + [previous])
                continue
            previous = item.title
            page = reader.get_destination_page_number(item)
            if page is not None:
                result.setdefault((page + 1, key(previous)), []).append(parents)
    visit(reader.outline, [])
    return result


def page_lines(page, number):
    # Embedded font bounding boxes can overlap adjacent lines. The text matrix
    # carries the actual printed baseline, including for small-cap headings.
    groups = []
    for c in sorted(page.chars, key=lambda c: (page.height-c["matrix"][5], c["x0"])):
        y = page.height - c["matrix"][5]
        if not groups or y-groups[-1][0] > 1.7:
            groups.append((y, []))
        groups[-1][1].append(c)
    split = page.width * .523
    def row(chars):
        chars = sorted(chars, key=lambda c: c["x0"])
        out, end, cells = "", None, []
        for c in chars:
            value = c["text"]
            if "SC" in c["fontname"] and c["size"] < max_size*.85:
                value = value.lower()
            gap = c["x0"]-end if end is not None else 0
            if gap > 8 and out.strip():
                cells.append(out.strip())
                out = ""
            elif gap > 1.8 and out and not out.endswith(" "):
                out += " "
            out += value
            end = c["x1"]
        cells.append(out.strip())
        return {"t":"  ".join(x for x in cells if x), "p":number,
                "s":round(max(c["size"] for c in chars),1), "cells":cells}
    left, right, result, footer = [], [], [], []
    # Detect repeated text-column starts independently on each page.
    aligned = sum(any(split-5 < c["x0"] < split+13 and c["text"].strip() for c in cs)
                  and any(c["x0"] < page.width*.30 for c in cs) for _,cs in groups)
    full_table = False
    for y,chars in groups:
        chars = [c for c in chars if c["text"]]
        if not chars:
            continue
        max_size = max(c["size"] for c in chars)
        if y > page.height*.955:
            footer.append(row(chars)["t"])
            continue
        wide = any(c["x0"] < split-1 and c["x1"] > split+1 and c["text"].strip() for c in chars)
        full = row(chars)
        # A repeated column header can span the full type area on a two-column page.
        if len(full["cells"]) >= 3 and (
                {"Damage", "Properties"}.issubset(full["cells"]) or
                all(any(label in cell for cell in full["cells"]) for label in ("Armor Class", "Weight", "Cost")) or
                ("Level" in full["cells"] and any("Features" in c for c in full["cells"]))):
            full_table = True
        elif full_table and full["s"] >= 12:
            full_table = False
        if wide or aligned < 5 or full_table:
            result.extend(left+right)
            left, right = [], []
            result.append(row(chars))
        else:
            for col,part in [(left,[c for c in chars if c["x0"] < split]),
                             (right,[c for c in chars if c["x0"] >= split])]:
                if part and any(c["text"].strip() for c in part):
                    col.append(row(part))
    return [r for r in result+left+right if r["t"]], footer


def book_rows(page):
    """Keep the PDF's authored text runs together. Use coordinates for cells, not to splice columns."""
    rows, chars = [], []
    def emit():
        if not chars: return
        size=max(c["size"] for c in chars)
        cells,starts,word=[],[],""
        end=None
        for c in chars:
            gap=c["x0"]-end if end is not None else 0
            if gap>7 and word.strip():
                cells.append(word.strip()); word=""
            if not word: starts.append(round(c["x0"],1))
            if gap>1.8 and word and not word.endswith(" "): word+=" "
            value=c["text"]
            if "SC" in c["fontname"] and c["size"]<size*.85: value=value.lower()
            word+=value; end=c["x1"]
        if word.strip(): cells.append(word.strip())
        if not cells:return
        first=next((c for c in chars if c["text"].strip()),chars[0])
        rows.append(dict(t=" ".join(cells),cells=cells,x=starts[:len(cells)],y=round(page.height-first["matrix"][5],1),
                         s=round(size,1),font=first["fontname"].split("+")[-1]))
    for c in page.chars:
        if page.height-c["matrix"][5]>page.height*.955:continue
        if chars and (abs(c["matrix"][5]-chars[0]["matrix"][5])>1.7 or c["x0"]<chars[-1]["x1"]-2):
            emit();chars=[]
        chars.append(c)
    emit()
    return rows


def missing_spell_heading(rows, native):
    def spell_headings(lines):
        titles = set()
        for i, line in enumerate(lines[:-3]):
            if line["s"] < 10.5 or len(line["cells"]) != 1:
                continue
            following = [r["t"] for r in lines[i+1:i+6]]
            if (re.search(r"\b(?:Level [1-9]|Cantrip)\b", following[0], re.I)
                    and any(t.startswith("Casting Time:") for t in following[:3])
                    and any(t.startswith("Range:") for t in following)):
                titles.add(line["t"])
        return titles
    return bool(spell_headings(native) - spell_headings(rows))


def equipment_rows(page):
    """Reassemble wrapped weapon rows using the positions of the PDF headers."""
    native = page["bookLines"]
    labels = ["Name", "Damage", "Properties", "Mastery", "Weight", "Cost"]
    if not any(r["cells"] == labels for r in native):
        return page["lines"]
    rows, columns, current = [], None, None
    for line in native:
        if line["cells"] == labels:
            rows.append(line)
            columns, current = line["x"], None
            continue
        if not columns or line["s"] >= 11 or line["t"].endswith(" Weapons"):
            rows.append(line)
            current = None
            continue
        fields = [""] * len(labels)
        for x, value in zip(line["x"], line["cells"]):
            i = min(range(len(columns)), key=lambda j: abs(x-columns[j]))
            fields[i] = (fields[i]+" "+value).strip()
        if fields[0]:
            current = dict(line, cells=fields)
            rows.append(current)
        elif current:
            current["cells"] = [(a+" "+b).strip() for a,b in zip(current["cells"],fields)]
        else:
            rows.append(line)
    return rows


def extract(pdf, optical=None):
    reader = PdfReader(pdf)
    outline = bookmarks(reader)
    def sections(items, depth=0):
        for item in items:
            if isinstance(item,list): yield from sections(item,depth+1)
            else:
                pn=reader.get_destination_page_number(item)
                if pn is not None: yield {"page":pn+1,"title":item.title,"depth":depth}
    navigation=list(sections(reader.outline))
    root_depth=next((s["depth"] for s in navigation if re.match(r"Chapter \d+",s["title"],re.I)),None)
    if root_depth is None:
        roots=[s for s in navigation if s["depth"]==0]
        root_depth=1 if len(roots)==1 and len(navigation)>1 else min((s["depth"] for s in navigation),default=0)
    for s in navigation:s["depth"]+=1-root_depth
    chapters=sorted((s["page"],key(re.sub(r"^Chapter \d+\s*:\s*","",s["title"],flags=re.I)))
                    for s in navigation if s["depth"]==1)
    if optical is None: optical=recognize(pdf,scanned_pages(pdf))
    audited=[]
    if optical:
        with open(pdf,"rb") as file: fingerprint=hashlib.file_digest(file,"sha256").hexdigest()
        corrections=Path(__file__).with_name("scan-reviews")/(fingerprint+".json")
        if corrections.is_file(): audited=json.loads(corrections.read_text(encoding="utf-8"))
    optical_titles={}
    overlay_text={}
    def comparison(text):
        # Ignore only whitespace, discretionary line wraps and typography.
        # Preserve digits, signs and punctuation when comparing mechanics.
        return re.sub(r"\s+", "", text.replace("’","'").replace("−","-").replace("\u00ad","")).casefold()
    pages, stream, review, images = [], [], [], {}
    with pdfplumber.open(pdf) as book:
        for number, page in enumerate(book.pages, 1):
            if number in optical:
                printed=reading_rows(optical[number],[s["title"] for s in navigation if s["page"]==number])
                original=book_rows(page)
                optical_titles[number]={key(r["t"]) for r in original}
                overlay_text[number]=comparison(" ".join(r["t"] for r in original))
                for record in (r for r in audited if r["page"]==number):
                    if "printedLine" in record:
                        hits = [r for r in printed if r["t"].casefold() == record["printedLine"].casefold()]
                        if len(hits) == 1:
                            hits[0].update(t=record["replacement"],cells=[record["replacement"]],s=10,font="OCRBody")
                        continue
                    x0,y0,x1,y1=record["box"]
                    inside=[i for i,r in enumerate(printed) if x0<=r["x"][0]<=x1 and y0<=r["y"]<=y1]
                    if not inside:raise ValueError("Verified scan region missing on PDF page "+str(number))
                    replacement=[]
                    for j,t in enumerate(record["lines"]):
                        size=16 if j==0 else 12 if t in {"Traits","Actions"} else 10
                        if t.startswith("MOD SAVE"):size=6
                        replacement.append(dict(t=t,x=[x0],y=y0+(y1-y0)*j/len(record["lines"]),s=size,
                                                cells=[t],font="GillSans" if size>=12 else "OCRBody",audited=True))
                    positions=set(inside)
                    printed=[r for i,r in enumerate(printed[:inside[0]])]+replacement+[r for i,r in enumerate(printed) if i>inside[0] and i not in positions]
                native=printed
                rows=[dict(r,p=number) for r in native]
                footer=[]
            else:
                rows, footer = page_lines(page, number)
                native = book_rows(page)
            chapter = next((name for pn,name in reversed(chapters) if pn <= number), "")
            if chapter == "spells" and missing_spell_heading(rows, native):
                # Staggered left/right columns can alternate in baseline order.
                # Keep the entire page in authored order so the preceding spell
                # ends at the same heading at which the next one starts.
                rows = [dict(t=r["t"], p=number, s=r["s"], cells=r["cells"]) for r in native]
            if not rows or (page.images and number not in optical):
                review.append({"page": number, "reason": "Check images or scanned text against PDF"})
            art = []
            if page.images and number not in optical:
                try:
                    for image in reader.pages[number-1].images:
                        digest = hashlib.sha256(image.data).hexdigest()
                        ext = Path(image.name).suffix.lower()
                        if ext not in {".png", ".jpg", ".jpeg", ".jp2", ".tif", ".tiff", ".bmp", ".gif"}:
                            continue
                        filename = digest+ext
                        images.setdefault(filename,base64.b64encode(image.data).decode("ascii"))
                        if filename not in art: art.append(filename)
                except Exception as exc:
                    review.append({"page":number,"reason":"Image decoding requires review: "+str(exc)})
            pages.append({"page": number, "lines": rows, "bookLines":native, "footer": footer, "images":art})
            # These chapters use nested or wrapped headings and staggered
            # columns. Keep the native reading order for their entity bodies;
            # equipment tables retain their separate coordinate-based reader.
            if number not in optical and chapter in {"classes", "equipment", "gameplay toolbox", "character origins", "feats"}:
                stream.extend(dict(t=r["t"], p=number, s=r["s"], cells=r["cells"]) for r in native)
            else:
                stream.extend(rows)
            page.close()

    # A bookmark may land on the preceding page. Require the printed heading
    # too, and use the physical page of the text for the citation.
    classes = {title for (_,title), paths in outline.items()
               if any(parents and key(parents[-1])=="classes" for parents in paths)}
    combined = []
    for row in stream:
        if (combined and " Subclass:" in combined[-1]["t"]
                and combined[-1]["s"] == row["s"] and combined[-1]["p"] == row["p"]
                and (row["p"], key(combined[-1]["t"]+" "+row["t"])) in outline):
            title = combined[-1]["t"]+" "+row["t"]
            combined[-1] = dict(combined[-1], t=title, cells=[title])
        else:
            combined.append(row)
    stream = combined
    starts = {}
    tool_group = None
    groups = {}
    containers = {key(label) for paths in outline.values() for parents in paths for label in parents}
    for i, row in enumerate(stream):
        t, size, pn = row["t"], row["s"], row["p"]
        following = [r["t"] for r in stream[i+1:i+9]]
        if not following or len(t) > 100 or size < 10.5:
            continue
        if len(row["cells"]) != 1 or not t[:1].isupper() or t in {"Traits", "Actions", "Reactions", "Legendary Actions"}:
            continue
        n = following[0]
        kind, level = None, None
        chapter = next((name for page,name in reversed(chapters) if page<=pn), "")
        if t in {"Artisan’s Tools", "Artisan's Tools", "Other Tools"} and chapter=="equipment":
            tool_group = "artisan" if t!="Other Tools" else "other"
        if t=="Adventuring Gear": tool_group=None
        if re.match(r"(Tiny|Small|Medium|Large|Huge|Gargantuan)\b", n, re.I) and any(re.match(r"AC\s+\d", f) for f in following[:3]) and any(re.match(r"HP\s+\d", f) for f in following[:5]):
            kind = "creature"
        elif any(f.startswith("Casting Time:") for f in following[:3]) and any(f.startswith("Range:") for f in following[:5]):
            m = re.search(r"\bLevel\s+([1-9])\b", n, re.I)
            if m or "cantrip" in n.lower():
                kind, level = "spell", int(m[1]) if m else 0
        elif re.match(r"(?:Origin|General|Fighting Style|Epic Boon) Feat\b", n):
            kind = "feat"
        elif re.match(r"(Wondrous Item|Weapon|Armor|Potion|Ring|Rod|Staff|Wand|Scroll)\b.*,\s*(Common|Uncommon|Rare|Very Rare|Legendary|Artifact|Varies)\b", " ".join(following[:2]), re.I):
            kind = "item"
        elif re.match(r".+\s+\[Condition\]$", t, re.I):
            kind = "condition"
        elif re.match(r"(?:Deadly|Nuisance|Dangerous) Trap\s*\(", n):
            kind = "trap"
        elif chapter=="rules glossary" and size==12:
            kind = "action" if t.endswith("[Action]") else "rule"
        elif re.search(r"\((?:[\d,½]+ [CGESP]P|Varies)\)$",t,re.I):
            if re.fullmatch(r"(?:Contact|Ingested|Inhaled|Injury) Poison", n, re.I):
                kind="poison"
            elif chapter=="equipment":
                if tool_group and n.startswith("Ability:"):
                    kind="tool"
                    groups[i]=tool_group
                elif re.search(r"\bPack \(",t): kind="pack"
                else: kind="gear"
        elif chapter=="classes" and key(t) in classes and size>=16:
            kind="class"
        elif " Subclass: " in t and key(t.split(" Subclass: ",1)[0]) in classes:
            kind = "subclass"
        else:
            parents = outline.get((pn, key(t)), [])
            category = {p[-1] for p in parents if p}
            if category == {"Character Backgrounds"}: kind = "background"
            if category == {"Character Species"}: kind = "species"
            if category == {"Classes"}: kind = "class"
            if category and all(key(label) in {"lore","locations","planes of existence","cosmology","deities","factions"} for label in category):
                kind="lore"
            if (parents and not kind and key(t) not in containers and
                    chapter in {"playing the game","gameplay toolbox","running the game","rules"}):
                kind="rule"
        if kind:
            starts[i] = (kind, level)
    cards = [dict(name=r["name"],kind=r["kind"],level=None,parent=None,pages=[r["page"]],lines=r["lines"],
                  visuallyReviewed=True,legacyGenerated=r.get("legacyGenerated")) for r in audited if "kind" in r]
    for i, (kind, level) in starts.items():
        title = stream[i]
        if title.get("audited"):continue
        j = i + 1
        while j < len(stream):
            r = stream[j]
            if j in starts or r["s"] >= title["s"] - .25 and r["s"] > 10.5:
                break
            j += 1
        section = stream[i:j]
        if title["p"] in optical:
            heading=key(title["t"])
            if heading not in optical_titles[title["p"]] and (title["p"],heading) not in outline:
                review.append({"page":title["p"],"title":title["t"],"reason":"Optical title lacks independent confirmation; no entry created"})
                continue
            if j not in starts or starts[j][0] != kind:
                review.append({"page":title["p"],"title":title["t"],"reason":"Scanned section ends at an unconfirmed boundary; retained in book for review"})
                continue
            if any(comparison(r["t"]) not in overlay_text.get(r["p"],"") for r in section[1:] if r["p"] in optical):
                review.append({"page":title["p"],"title":title["t"],"reason":"Printed body and hidden text disagree; verify wording and mechanics before creating the entry"})
                continue
            if kind=="creature" and (not all(any(re.search(r"\b"+stat+r"\s+\d+\s+[+−-]?\d+\s+[+−-]?\d+",r["t"],re.I) for r in section) for stat in ("Str","Dex","Con","Int","Wis","Cha"))
                                    or not any(key(r["t"])=="actions" for r in section)):
                review.append({"page":title["p"],"title":title["t"],"reason":"Scanned ability scores or action boundary require verification; no statblock created"})
                continue
        if j-i < 2:
            review.append({"page": title["p"], "title": title["t"], "reason": "Unverified terminal or short boundary"})
            continue
        name = re.sub(r"\s+\[(?:Condition|Action)\]$", "", title["t"], flags=re.I)
        if kind in {"gear","tool","poison","pack"}: name=name.rsplit(" (",1)[0]
        parent=groups.get(i)
        if kind=="subclass": parent,name=name.split(" Subclass: ",1)
        cards.append({"name": name, "kind": kind, "level": level,"parent":parent, "pages": sorted({r["p"] for r in section}), "lines": [r["t"] for r in section]})
    for page in pages:
        if page["page"] in optical:
            continue  # Scanned equipment tables require independently verified cells.
        headers, family, group = [], "", ""
        rows=equipment_rows(page)
        for j,row in enumerate(rows):
            cells=row["cells"]
            if cells==["Name","Damage","Properties","Mastery","Weight","Cost"]:
                headers,family,group=cells,"weapon",""
                continue
            if len(cells)>=5 and cells[0]=="Armor" and cells[-1]=="Cost":
                headers,family,group=cells,"armor",""
                continue
            if not headers: continue
            m=re.fullmatch(r"(Simple Melee|Simple Ranged|Martial Melee|Martial Ranged) Weapons",row["t"])
            armor=re.match(r"(Light|Medium|Heavy) Armor\b",row["t"])
            if m or armor:
                group=(m or armor)[1]
                continue
            if family=="armor" and row["t"].startswith("Shield ("):
                group="Shield"
                continue
            if len(cells)!=len(headers) or not group or not re.fullmatch(r"[\d,]+ [GCSEP]P",cells[-1]):
                continue
            if j+1<len(rows) and len(rows[j+1]["cells"])==1 and rows[j+1]["s"]<10 and not re.search(r"Armor|Weapons|^Shield \(",rows[j+1]["t"]):
                review.append({"page":page["page"],"title":cells[0],"reason":"Table row has a possible continuation"})
                continue
            cards.append({"name":cells[0],"kind":family,"parent":group,"level":None,"pages":[page["page"]],
                          "lines":[cells[0]]+[h+": "+v for h,v in zip(headers[1:],cells[1:])]})
    found = {(c["pages"][0], key(c["name"])) for c in cards}
    for (page, name) in outline:
        if (page, name) not in found:
            review.append({"page": page, "title": name, "reason": "Book section; no independently recognized card signature"})
    known=found|set(outline)
    for i,r in enumerate(stream):
        pair=(r["p"],key(r["t"]))
        if i not in starts and r["s"]>=12 and pair not in known and len(r["cells"])==1 and r["t"] not in {"Actions","Traits","Reactions","Legendary Actions","Bonus Actions"}:
            review.append({"page":r["p"],"title":r["t"],"reason":"Heading retained in book; check whether a separate entry is needed"})
            known.add(pair)
    return {"pages": pages, "cards": cards, "review": review,"images":images,"sections":navigation,
            "opticalPages":sorted(optical)}


if __name__ == "__main__":
    Path(sys.argv[2]).write_text(json.dumps(extract(sys.argv[1]), ensure_ascii=False), encoding="utf-8")

