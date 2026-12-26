"""Audit the browser's drawing with independent PDF readers and a rendered copy."""
import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import pdfplumber
import pypdf
from PIL import Image, ImageChops

MM = 25.4 / 72
DPI = 144
PAGES = [
    ("ASSEMBLY-910", "A3", (420, 297), "1:2", (84, 56, 39), 0.5, ("84", "32°")),
    ("BUSH-910", "A4", (297, 210), "2:1", (31, 31, 21), 2, ("R8.3", "R15.5")),
    ("BASE-910", "A3", (420, 297), "1:1", (84, 56, 18), 1, ("84",)),
]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def near(actual, expected, tolerance, label):
    require(len(actual) == len(expected) and all(abs(a - b) <= tolerance for a, b in zip(actual, expected)),
            f"{label} 实测 {actual}，预期 {expected} ±{tolerance}")


def extent(boxes):
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def inside(bbox, w, h, margin, label):
    require(bbox[0] >= margin and bbox[1] >= margin and bbox[2] <= w - margin and bbox[3] <= h - margin,
            f"{label} 超出边界，范围 {bbox} mm")


def rows(paths, number):
    bands = []
    for box in sorted(paths, key=lambda box: box[1]):
        if not bands or box[1] > bands[-1][0] + 12:
            bands.append((box[3], [box]))
        else:
            bottom, paths_in_band = bands[-1]
            paths_in_band.append(box)
            bands[-1] = (max(bottom, box[3]), paths_in_band)
    require(len(bands) == 2, f"第 {number} 页应有上下两排独立视图")
    return [extent(group) for _, group in bands]


def measure(page, spec, number):
    title, paper, size, scale, model, factor, labels = spec
    width, height = size
    words = page.extract_words()
    values = [word["text"] for word in words]
    require(title in values and all(other[0] not in values for other in PAGES if other[0] != title),
            f"第 {number} 页标题或页序错误")
    require(f"{paper} · {number} / {len(PAGES)}" in page.extract_text(), f"第 {number} 页标题栏页码错误")
    for label in (*labels, scale):
        require(label in values, f"第 {number} 页缺少数值 {label}")

    paths = [*page.lines, *page.rects, *page.curves]
    boxes = [(p["x0"] * MM, p["top"] * MM, p["x1"] * MM, p["bottom"] * MM) for p in paths]
    ink = extent([
        *boxes,
        *((char["x0"] * MM, char["top"] * MM, char["x1"] * MM, char["bottom"] * MM)
          for char in page.chars),
        *((image["x0"] * MM, image["top"] * MM, image["x1"] * MM, image["bottom"] * MM)
          for image in page.images),
    ])
    inside(ink, width, height, 7.6, f"第 {number} 页矢量与文字")
    frame = [box for path, box in zip(paths, boxes) if math.isclose(path["linewidth"] * MM, 0.4, abs_tol=1e-5)]
    require(frame, f"第 {number} 页缺少图框")
    near(extent(frame), (8, 8, width - 8, height - 8), 0.002, f"第 {number} 页图框")

    # Visible model strokes are 0.36 mm. Separate the columns at mid-sheet and
    # use the whitespace between each column's views to find their bounds.
    visible = [box for path, box in zip(paths, boxes)
               if math.isclose(path["linewidth"] * MM, 0.36, abs_tol=1e-5)]
    require(all(box[2] < width / 2 or box[0] > width / 2 for box in visible), f"第 {number} 页视图分栏错误")
    top, front = rows([box for box in visible if box[2] < width / 2], number)
    section, right = rows([box for box in visible if box[0] > width / 2], number)
    x, y, z = model
    views = {}
    for name, bbox, nominal in [("front", front, (x, z)), ("top", top, (x, y)), ("right", right, (y, z)),
                                ("section", section, (x, z))]:
        x0, y0, x1, y1 = bbox
        printed = (x1 - x0, y1 - y0)
        near(printed, tuple(value * factor for value in nominal), 0.025, f"第 {number} 页 {name} 纸面尺寸")
        views[name] = {"paperMm": printed, "modelMm": nominal}
    return {"title": title, "scale": scale, "views": views, "vectorAndTextBoundsMm": ink, "labels": labels}


def audit(source):
    reader = pypdf.PdfReader(source, strict=True)
    require(len(reader.pages) == len(PAGES), "PDF 页数错误")
    require(reader.root_object["/ViewerPreferences"]["/PrintScaling"] == "/None", "PDF 打印比例预设错误")
    results = []
    with pdfplumber.open(source) as drawing:
        for number, (page, layout, spec) in enumerate(zip(reader.pages, drawing.pages, PAGES), start=1):
            width, height = spec[2]
            require(page.rotation % 360 == 0 and page.user_unit == 1, f"第 {number} 页旋转或单位错误")
            require("/CropBox" in page, f"第 {number} 页未写入裁切框")
            media = [float(x) * MM for x in page.mediabox]
            crop = [float(x) * MM for x in page.cropbox]
            near(media, [0, 0, width, height], 0.002, f"第 {number} 页 MediaBox")
            near(crop, media, 0.002, f"第 {number} 页 CropBox")
            results.append(dict(measure(layout, spec, number), mediaBoxMm=media, cropBoxMm=crop))
    poppler = os.environ.get("SOLID_PDF_RENDERER", "pdftoppm")
    version = subprocess.run([poppler, "-v"], check=True, capture_output=True, text=True)
    with tempfile.TemporaryDirectory(prefix="solid-pdf-render-") as work:
        prefix = Path(work) / "sheet"
        rendered = subprocess.run([poppler, "-cropbox", "-r", str(DPI), "-gray", str(source), str(prefix)],
                                  capture_output=True, text=True)
        require(rendered.returncode == 0, rendered.stderr[-3000:])
        renders = sorted(Path(work).glob("sheet-*.pgm"))
        require(len(renders) == len(PAGES), "Poppler 渲染页数错误")
        for render, spec, result in zip(renders, PAGES, results):
            width, height = spec[2]
            with Image.open(render) as thumbnail:
                pixels = tuple(math.ceil(n / 25.4 * DPI - 1e-6) for n in spec[2])
                near(thumbnail.size, pixels, 1, f"{spec[0]} 渲染尺寸")
                dark = ImageChops.invert(thumbnail).point(lambda value: 255 if value > 40 else 0)
                bbox = dark.getbbox()
                require(bbox is not None and dark.histogram()[255] >= 3000, f"{spec[0]} 渲染为空")
                ink = tuple(pixel * 25.4 / DPI for pixel in bbox)
                inside(ink, width, height, 7.4, f"{spec[0]} 渲染油墨")
                near(ink, (8, 8, width - 8, height - 8), 0.5, f"{spec[0]} 渲染图框")
                result["renderedInkBoundsMm"] = ink
    return {"status": "passed", "readers": {"pypdf": pypdf.__version__, "pdfplumber": pdfplumber.__version__,
                                            "poppler": (version.stderr or version.stdout).splitlines()[0]},
            "pages": results}


def main():
    source, report = map(Path, sys.argv[1:])
    try:
        data = audit(source)
    except Exception as error:
        report.write_text(json.dumps({"status": "failed", "error": str(error)}, ensure_ascii=False, indent=2) + "\n")
        raise
    report.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    for page in data["pages"]:
        w, h = page["views"]["front"]["paperMm"]
        print(f'{page["title"]} · {page["scale"]} · 主视图 {w:.4f} × {h:.4f} mm，四视图比例、纸张、页序与裁切通过')


if __name__ == "__main__":
    main()
