"""Render each PDF page to PNG. Usage: python render.py <pdf> <outdir> [dpi]"""
import sys
from pathlib import Path

import pypdfium2 as pdfium

pdf_path, out = sys.argv[1], Path(sys.argv[2])
dpi = int(sys.argv[3]) if len(sys.argv) > 3 else 300
out.mkdir(parents=True, exist_ok=True)

pdf = pdfium.PdfDocument(pdf_path)
for i, page in enumerate(pdf, 1):
    image = page.render(scale=dpi / 72).to_pil()
    image.save(out / f"page{i}.png")
    print(f"page{i}.png", image.size)
