"""Read printed text in raster scans. Never use invisible overlay text as content."""
import concurrent.futures
import json
import os
from pathlib import Path
import statistics
import subprocess
import tempfile

import pypdfium2 as pdfium


def scanned_pages(pdf):
    numbers = []
    with pdfium.PdfDocument(pdf) as doc:
        for i in range(len(doc)):
            page = doc[i]
            w, h = page.get_size()
            image = any((x1-x0)*(y1-y0) >= .75*w*h
                        for x0,y0,x1,y1 in (obj.get_bounds() for obj in page.get_objects(filter=[3])))
            if image and not any(pdfium.raw.FPDFTextObj_GetTextRenderMode(obj) not in (3,7)
                                 for obj in page.get_objects(filter=[1])):
                numbers.append(i+1)
            page.close()
    return numbers


def compile_reader(folder):
    if os.name != "nt":
        raise RuntimeError("This scan requires the desktop Windows English OCR reader.")
    windows = Path(os.environ["SystemRoot"])
    framework = windows/"Microsoft.NET/Framework64/v4.0.30319"
    runtime = next((windows/"Microsoft.NET/assembly/GAC_MSIL/System.Runtime").glob("*/System.Runtime.dll"))
    kits = Path(os.environ["ProgramFiles(x86)"])/"Windows Kits/10/UnionMetadata"
    sdk = sorted(kits.glob("10.*/Windows.winmd"),key=lambda p:tuple(map(int,p.parent.name.split("."))))
    if not sdk: raise RuntimeError("Scanned PDF import needs Windows 10/11 SDK (UnionMetadata/Windows.winmd) and English OCR.")
    refs=[sdk[-1]]
    out = Path(folder)/"ScanReader.exe"
    result = subprocess.run([str(framework/"csc.exe"), "/nologo", "/out:"+str(out),
                             "/r:System.Web.Extensions.dll", "/r:"+str(runtime),
                             "/r:"+str(framework/"System.Runtime.WindowsRuntime.dll"),
                             *["/r:"+str(r) for r in refs], str(Path(__file__).with_name("ScanReader.cs"))],
                            capture_output=True, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
    if result.returncode:
        raise RuntimeError("Windows OCR reader could not build: "+result.stdout+result.stderr)
    return out


def read_batch(args):
    pdf, numbers, exe, folder = args
    output = {}
    with pdfium.PdfDocument(pdf) as doc, subprocess.Popen(
            [str(exe)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8",
            creationflags=subprocess.CREATE_NO_WINDOW) as reader:
        try:
            for n in numbers:
                page = doc[n-1]
                width,height = page.get_size()
                scale = min(3.2, 2900/max(width,height))
                bitmap = page.render(scale=scale)
                image = Path(folder)/("page-"+str(n)+".png")
                bitmap.to_pil().save(image,compress_level=1)
                bitmap.close()
                page.close()
                reader.stdin.write(str(image)+"\n")
                reader.stdin.flush()
                data = reader.stdout.readline()
                if not data: raise RuntimeError("Windows OCR stopped on PDF page "+str(n))
                output[n] = {"width":width, "height":height, "scale":scale, "lines":json.loads(data)}
                image.unlink()
        finally:
            reader.stdin.close()
    return output


def recognize(pdf, numbers):
    if not numbers: return {}
    workers = min(4,len(numbers),os.cpu_count() or 1)
    with tempfile.TemporaryDirectory(prefix="compendium-scan-") as folder:
        exe = compile_reader(folder)
        jobs = [(str(pdf),numbers[i::workers],exe,folder) for i in range(workers)]
        with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
            return {n:data for result in pool.map(read_batch,jobs) for n,data in result.items()}


def display_title(text):
    small = {"of","the","a","an","in","and","or","to","at","from"}
    return " ".join(w if w in {"D&D","AC","HP","DC","GM","XP","PB","SRD"} else w.lower() if i and w.lower() in small else w.capitalize()
                    for i,w in enumerate(text.split()))


def reading_rows(data, bookmarks):
    """Split two-column body lines at the gutter, retaining full-width headings."""
    import re
    width,height,scale = data["width"],data["height"],data["scale"]
    lines = []
    for words in data["lines"]:
        if not words: continue
        parts=[[]]
        for word,x,y,w,h in words:
            x,y,w,h=x/scale,y/scale,w/scale,h/scale
            if parts[-1]:
                last=parts[-1][-1]
                if last[1]+last[3]<width*.51 and x>=width*.49 and x-last[1]-last[3]>width*.023:
                    parts.append([])
            parts[-1].append((word,x,y,w,h))
        for part in parts:
            text=" ".join(a[0] for a in part)
            x=min(a[1] for a in part); end=max(a[1]+a[3] for a in part)
            y=statistics.median(a[2]+a[4] for a in part)
            if y>height*.955 or end<width*.05 or x>width*.96:continue
            size=statistics.median(a[4] for a in part)
            lines.append((text,x,end,y,size,part))
    if not lines:return []
    left=[a for a in lines if a[2]<width*.53 and len(a[0])>24]
    right=[a for a in lines if a[1]>=width*.47 and len(a[0])>24]
    columns=len(left)>=3 and len(right)>=3
    spans=sorted(a[3] for a in lines if columns and a[1]<width*.43 and a[2]>width*.58)
    from bisect import bisect_left
    lines.sort(key=lambda a:(bisect_left(spans,a[3]), a[3] in spans, columns and a[1]>=width*.47,a[3],a[1]))
    canonical={t.casefold():t for t in bookmarks}
    result=[]
    for text,x,end,y,size,words in lines:
        # OCR often returns the cells of a table as separate lines. Retain
        # word positions so that aligned columns can be recognised downstream.
        cells=[]; xs=[]; last=None
        for word,wx,wy,ww,wh in words:
            if last is None or wx-last>max(9,size*1.25):
                cells.append(word);xs.append(round(wx,1))
            else:cells[-1]+=" "+word
            last=wx+ww
        title=canonical.get(text.casefold())
        is_header = 2<len(text)<58 and text.isupper() and bool(re.search("[A-Z]{2}",text)) and not text.endswith((" OF"," THE"," A"," AN"," TO",","))
        is_header = is_header and not re.search(r"\d.*[+-]\d|MOD\s+SAVE",text,re.I)
        if title or is_header:
            text=title or display_title(text)
            if len(cells)==1: cells=[text]
        if (result and abs(result[-1]["y"]-y)<2.4 and x>result[-1]["end"]+7 and
              (not columns or (x>=width*.47)==(result[-1]["x"][0]>=width*.47))):
            previous=result[-1]
            previous["cells"].extend(cells);previous["x"].extend(xs);previous["end"]=end
            previous["t"]=" ".join(previous["cells"])
            continue
        result.append(dict(t=text,cells=cells,x=xs,end=end,y=round(y,1),
                           s=14 if title or is_header else 10,font="OCRHeading" if title or is_header else "OCRBody"))
    for i,r in enumerate(result[:-2]):
        if len(r["x"])<2 or r.get("tableRow"):continue
        def aligned(nextrow):
            return (len(nextrow["x"])==len(r["x"]) and
                    all(abs(a-b)<12 for a,b in zip(nextrow["x"],r["x"])))
        if not all(aligned(v) for v in result[i+1:i+3]):continue
        r["tableStart"]=True
        for j in range(i+1,len(result)):
            if not aligned(result[j]):break
            result[j]["tableRow"]=True
    return result
