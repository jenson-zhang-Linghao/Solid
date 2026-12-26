"""Read and audit the fixed v0.89 sheet-metal DXF exports using ezdxf."""
import argparse
import json
import math
from pathlib import Path

import ezdxf
from ezdxf import units

TOL = 1e-6


def require(condition, message):
    if not condition:
        raise ValueError(message)


def close(label, actual, expected):
    error = abs(actual - expected)
    require(error <= TOL, f"{label}: measured {actual}, expected {expected} ± {TOL} mm")
    return error


def vector(label, actual, expected):
    return max(close(label, a, b) for a, b in zip(actual, expected, strict=True))


def read(path, with_bends):
    doc = ezdxf.readfile(path)
    audit = doc.audit()
    require(not (audit.errors or audit.fixes),
            f"audit required repairs: {[issue.message for issue in audit.errors + audit.fixes]}")
    require(doc.units == units.MM, f"$INSUNITS should declare millimetres, found {doc.units}")
    require(doc.header.get("$MEASUREMENT") == 1, "expected the metric drawing flag")
    entities = list(doc.modelspace())
    require({e.dxftype() for e in entities} == ({"LWPOLYLINE", "CIRCLE", "LINE"} if with_bends else
                                               {"LWPOLYLINE", "CIRCLE"}), "unexpected model-space entity types")
    layers = sorted(layer.dxf.name for layer in doc.layers)
    require(all(name in layers for name in ("CUT", "BEND_UP", "BEND_DOWN")), "missing manufacturing layer table records")

    # Three tangent lengths, and neutral-axis turn lengths for 60° and -45°.
    width, first, second, third = 60, 45, 24, 23
    neutral_offset = 3 * 0.42
    rise, fall = math.pi / 3 * (4 + neutral_offset), math.pi / 4 * (5 + neutral_offset)
    total = first + rise + second + fall + third
    max_error = 0.0
    outlines = [e for e in entities if e.dxftype() == "LWPOLYLINE"]
    require(len(outlines) == 1, "expected exactly one outer cut contour")
    outline = outlines[0]
    require(outline.closed and outline.dxf.layer == "CUT", "cut contour is open or on the wrong layer")
    vector("cut plane normal", outline.dxf.extrusion, (0, 0, 1))
    close("cut plane elevation", outline.dxf.elevation, 0)
    points = list(outline.get_points("xyb"))
    expected = [(0, 0, 0), (total, 0, 0), (total, width, 0), (0, width, 0)]
    require(len(points) == len(expected), "closed outline has an unexpected vertex count")
    # Permit cyclic vertex order while preserving positive winding and exact
    # edges. This also excludes a self-intersecting ordering of the four corners.
    start = min(range(len(points)), key=lambda i: math.hypot(points[i][0], points[i][1]))
    for point, target in zip(points[start:] + points[:start], expected, strict=True):
        max_error = max(max_error, vector("outer contour vertex/bulge", point, target))
    outer_area = abs(sum(a[0] * b[1] - a[1] * b[0] for a, b in zip(points, points[1:] + points[:1]))) / 2
    expected_holes = [(12, 22, 2.5), (first + rise + 12, 38, 3), (first + rise + second + fall + 9, 26, 2)]
    holes = sorted((e for e in entities if e.dxftype() == "CIRCLE"), key=lambda e: e.dxf.center.x)
    require(len(holes) == len(expected_holes), "wrong number of circle holes")
    hole_records = []
    for e, (x, y, radius) in zip(holes, expected_holes, strict=True):
        require(e.dxf.layer == "CUT", "hole is outside the cutting layer")
        vector("hole plane normal", e.dxf.extrusion, (0, 0, 1))
        max_error = max(max_error, vector("hole centre", e.dxf.center, (x, y, 0)))
        max_error = max(max_error, close("hole radius", e.dxf.radius, radius))
        hole_records.append({"centerMm": list(e.dxf.center), "radiusMm": e.dxf.radius, "layer": e.dxf.layer})

    lines = sorted((e for e in entities if e.dxftype() == "LINE"), key=lambda e: e.dxf.start.x)
    expected_lines = [("BEND_UP", first + rise / 2), ("BEND_DOWN", first + rise + second + fall / 2)] if with_bends else []
    require(len(lines) == len(expected_lines), "unexpected bend line count, or bend lines leaked into cut-only export")
    bends = []
    for line, (layer, x) in zip(lines, expected_lines, strict=True):
        require(line.dxf.layer == layer, f"fold should be on {layer}, found {line.dxf.layer}")
        start, end = sorted((tuple(line.dxf.start), tuple(line.dxf.end)), key=lambda p: p[1])
        max_error = max(max_error, vector("bend line start", start, (x, 0, 0)),
                        vector("bend line end", end, (x, width, 0)))
        bends.append({"layer": layer, "startMm": start, "endMm": end})
    return {
        "dxfVersion": doc.dxfversion, "lengthUnit": "mm", "insunits": doc.units, "metric": True,
        "auditErrors": len(audit.errors), "auditRepairs": len(audit.fixes), "layers": layers,
        "outline": {"closed": True, "layer": outline.dxf.layer, "verticesMm": [list(p[:2]) for p in points],
                    "lengthMm": max(p[0] for p in points), "widthMm": max(p[1] for p in points),
                    "netAreaMm2": outer_area - sum(math.pi * hole.dxf.radius ** 2 for hole in holes)},
        "holes": hole_records, "bends": bends, "maxCoordinateErrorMm": max_error, "toleranceMm": TOL,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    result = {"reader": "ezdxf", "version": ezdxf.__version__, "samples": {}}
    for name, with_bends in [("flat-bends.dxf", True), ("flat-cut.dxf", False)]:
        try:
            result["samples"][name] = {"status": "passed", **read(args.directory / name, with_bends)}
        except Exception as exc:
            result["samples"][name] = {"status": "failed", "error": str(exc)}
    args.report.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return 1 if any(row["status"] != "passed" for row in result["samples"].values()) else 0


if __name__ == "__main__":
    raise SystemExit(main())
