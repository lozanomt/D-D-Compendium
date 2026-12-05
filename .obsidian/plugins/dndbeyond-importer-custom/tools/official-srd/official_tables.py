"""Normalize wide printed tables into single reading-order blocks and equipment rows."""
import sys,json
from pathlib import Path
import pdfplumber
from official_layout import column_lines

def extract(pdf,layout):
    wide={}
    with pdfplumber.open(pdf) as doc:
        for n,cols in enumerate(layout,1):
            page=doc.pages[n-1]
            glyphs=[dict(c,top=page.height-c["matrix"][5]) for c in page.chars if c["text"].strip() and c["matrix"][5]>30]
            # A glyph in the center gutter is positive evidence of a page-wide layout.
            seeds=[c["top"] for c in glyphs if 294<c["x0"]<305 and "GillSans" in c["fontname"] and c["size"]<11]
            if n==86:seeds.append(643)  # Fiendish Legacies spans both columns.
            if n==92:seeds.append(344.6)  # Armor spans both columns with an empty center gutter.
            shared=sorted({l[1] for col in cols for l in col if "GillSans" in l[2] and l[3]<11})
            bands=[]
            for y in shared:
                if not bands or y-bands[-1][-1]>18:bands.append([])
                bands[-1].append(y)
            for ys in bands:
                if not any(ys[0]-.5<=y<=ys[-1]+.5 for y in seeds):continue
                a,b=ys[0]-.6,ys[-1]+.6
                # Only collapse a band composed of table typography on both sides.
                rows=[l for col in cols for l in col if a<=l[1]<=b]
                if any("GillSans" not in l[2] or l[3]>11 for l in rows):continue
                data=list(column_lines([c for c in glyphs if a<=c["top"]<=b]))
                wide.setdefault(str(n),[]).append([a,b,data])
            page.close()
    return wide
if __name__=="__main__":
    pages=json.loads(Path(sys.argv[2]).read_text("utf8"))
    Path(sys.argv[3]).write_text(json.dumps(extract(sys.argv[1],pages),ensure_ascii=False),encoding="utf8")

