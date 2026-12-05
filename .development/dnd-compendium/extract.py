"""Generate the first spell fixture from the English SRD 5.2.1 PDF (pypdf)."""
import json
import re
import sys
from pathlib import Path
from pypdf import PdfReader

reader = PdfReader(sys.argv[1])
if "System Reference Document 5.2.1" not in reader.pages[0].extract_text():
    raise ValueError("Expected the English SRD 5.2.1")
text = reader.pages[130].extract_text()
spell = text.split("\nFireball\n", 1)[1].split("\nOtherworldly Steed\n", 1)[0]
lines = spell.strip().splitlines()
level, *fields = lines[:5]
if level != "Level 3 Evocation (Sorcerer, Wizard)" or len(fields) != 4:
    raise ValueError("Unexpected spell layout")
paragraphs = re.split(r"\n (?=\S)", "\n".join(lines[5:]))
def unwrap(value):
    return re.sub(r"\s+", " ", re.sub(r" -\n", "", value)).strip()
body = [unwrap(part) for part in paragraphs]
if len(body) != 3 or not body[-1].endswith("level above 3."):
    raise ValueError("Incomplete spell description")
card = {"name": "Fireball", "kind": "spell", "id": "spell-fireball",
        "source": "SRD 5.2.1", "sourceId": "srd-5.2.1",
        "detail": level, "fields": fields, "paragraphs": body,
        "citation": "https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf#page=131"}
Path(__file__).with_name("fireball.json").write_text(json.dumps(card, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
