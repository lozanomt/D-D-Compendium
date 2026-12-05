"""Extract page/column lines directly from Wizards' English SRD 5.2.1."""
from collections import Counter
from pathlib import Path
import hashlib, json, sys
import pdfplumber

PDF_HASH = "8974902d109d6e63672d7c490bde9ccf052410503d9cfa768237154fbc5e3d87"

def column_lines(words):
    lines = []
    for word in sorted(words, key=lambda w:(w["top"],w["x0"])):
        if not lines or word["top"]-lines[-1][0]["top"]>3.1:
            lines.append([])
        lines[-1].append(word)
    for line in lines:
        line.sort(key=lambda w:w["x0"])
        weights=Counter()
        text=""
        end=None
        cells=[]
        for w in line:
            gap=w["x0"]-end if end is not None else 0
            token=w["text"]
            if gap>5.0 and text:
                cells.append(text.strip());text=""
            if text and gap>0.9:text+=" "
            text+=token
            end=w["x1"]
            weights[(w["fontname"].split("+")[-1],round(w["size"],1))]+=len(token)
        cells.append(text.strip())
        font,size=weights.most_common(1)[0][0]
        yield [round(line[0]["x0"],1),round(min(w["top"] for w in line),1),font,size,cells]

def read(file):
    if hashlib.sha256(file.read_bytes()).hexdigest()!=PDF_HASH:raise ValueError("Unexpected SRD PDF fingerprint")
    pages=[]
    with pdfplumber.open(file) as pdf:
        for page in pdf.pages:
            # Font bounding boxes in this PDF disagree by up to two printed lines.
            # The text matrix gives the actual common baseline across font changes.
            words=[dict(c,top=page.height-c["matrix"][5]) for c in page.chars
                   if c["matrix"][5]>30 and c["text"].strip()]
            pages.append([list(column_lines([w for w in words if (w["x0"]>=297)==right])) for right in (False,True)])
            page.close()
    return pages

if __name__=="__main__":
    Path(sys.argv[2]).write_text(json.dumps(read(Path(sys.argv[1])),ensure_ascii=False),encoding="utf8")

