"""Run with FreeCAD's Python and put its module directory on PYTHONPATH."""
import FreeCAD

import argparse
import json
import math
from pathlib import Path
import re

import Part

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("mode", choices=["prepare", "verify"])
parser.add_argument("directory", type=Path)
args = parser.parse_args()


def bounds(shape):
    b = shape.optimalBoundingBox(False, False)
    return [b.XMin, b.YMin, b.ZMin, b.XMax, b.YMax, b.ZMax]


def checked(shape):
    assert shape.isValid(), "Invalid B-rep"
    assert len(shape.Solids) == 1
    cylinders = set()
    for face in shape.Faces:
        surface = face.Surface
        if isinstance(surface, Part.Cylinder):
            axis = surface.Axis
            direction = tuple(round(abs(coord), 6) for coord in (axis.x, axis.y, axis.z))
            cylinders.add((round(surface.Radius, 6), *direction))
    return {"boundsMm": bounds(shape), "volumeMm3": shape.Volume, "solids": 1,
            "faces": len(shape.Faces), "cylinders": sorted(cylinders)}


def external_shapes():
    point = FreeCAD.Vector
    bracket = Part.makeBox(85, 42, 12, point(-22, -8, 13))
    bracket = bracket.fuse(Part.makeBox(85, 8, 30, point(-22, -8, 24)))
    for x in [-7, 47]:
        bracket = bracket.cut(Part.makeCylinder(4.5, 16, point(x, 18, 11)))
        bracket = bracket.cut(Part.makeCylinder(3, 10, point(x, -9, 42), point(0, 1, 0)))
    grid = Part.makeBox(208, 122, 16, point(-113, 9, -6))
    tools = []
    for i in range(12):
        for j in range(7):
            x, y = -100 + 16 * i, 20 + 16 * j
            hole = Part.makeCylinder(2.5 + (i % 3) * 0.25, 20, point(x, y, -8))
            if (i + j) % 2 == 0:
                hole = hole.fuse(Part.makeCone(3, 5, 3, point(x, y, 7)))
            tools.append(hole)
    grid = grid.cut(Part.makeCompound(tools))
    return {"external-bracket": bracket.removeSplitter(), "external-grid": grid.removeSplitter()}


reference_file = args.directory / "external-reference.json"
if args.mode == "prepare":
    reference = {}
    for name, shape in external_shapes().items():
        reference[name] = checked(shape)
        shape.exportStep(str(args.directory / (name + ".step")))
    reference_file.write_text(json.dumps(reference, indent=2))
else:
    reference = json.loads(reference_file.read_text())
    reference.update({
        "plate": {"boundsMm": [-40, -20, 20, 40, 20, 30], "volumeMm3": 32000 - 320 * math.pi,
                  "cylinders": [[4, 0, 0, 1]]},
        "flange": {"boundsMm": [-50, -50, 0, 50, 50, 12], "volumeMm3": 79338.2193,
                   "cylinders": [[r, 0, 0, 1] for r in [3.3, 5.5, 16, 50]]},
        "stepped-shaft": {"boundsMm": [-4, -34, -20, 44, 14, 60], "volumeMm3": 19200 * math.pi,
                          "cylinders": [[r, 0, 0, 1] for r in [12, 16, 24]]},
    })
    report = {"freecad": FreeCAD.Version()[:3], "occ": Part.OCC_VERSION, "samples": {}}
    for name, expected in reference.items():
        names = [name, name + "-roundtrip"] if name.startswith("external-") else [name]
        for model in names:
            path = args.directory / (model + ".step")
            assert re.search(r"SI_UNIT\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)", path.read_text(), re.I), path
            record = checked(Part.read(str(path)))
            length_difference = max(abs(a - b) for a, b in zip(record["boundsMm"], expected["boundsMm"]))
            volume_difference = abs(record["volumeMm3"] - expected["volumeMm3"]) / expected["volumeMm3"]
            assert length_difference <= 0.01, (model, record)
            assert volume_difference <= 0.0001, (model, record)
            for radius, *axis in expected["cylinders"]:
                assert any(abs(r - radius) <= 0.005 and d == axis
                           for r, *d in record["cylinders"]), (model, radius, axis, record)
            report["samples"][model] = {**record, "maxLengthErrorMm": length_difference,
                                         "relativeVolumeError": volume_difference}
    print(json.dumps(report, indent=2))
