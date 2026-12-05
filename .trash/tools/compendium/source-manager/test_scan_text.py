"""Run with the same Python interpreter configured for book imports."""
import os
import unittest
from pathlib import Path

from scan_text import reading_rows, recognize


class ScanReaderTest(unittest.TestCase):
    def test_columns_read_down_then_across(self):
        lines = []
        for y in (60, 74, 88):
            lines.append([["Text in the left column of the page", 40, y, 180, 8],
                          ["Text in the right column of the page", 330, y, 180, 8]])
        rows = reading_rows({"width":600,"height":800,"scale":1,"lines":lines}, [])
        self.assertEqual([r["x"][0] for r in rows], [40]*3+[330]*3)

    @unittest.skipUnless(os.environ.get("COMPENDIUM_PHB_PDF"), "requires original Handbook scan")
    def test_printed_titles_without_pdf_text_or_corrections(self):
        pages = recognize(Path(os.environ["COMPENDIUM_PHB_PDF"]), [126, 127])
        for page, titles in [(126,["Beast of the Land"]), (127,["Beast of the Sea","Beast of the Sky"])]:
            rows = reading_rows(pages[page], [])
            printed = [r["t"].casefold() for r in rows]
            for title in titles:
                self.assertIn(title.casefold(), printed)


if __name__ == "__main__":
    unittest.main()
