"""Generate or verify the independent two-solid STEP machining sample."""
import FreeCAD

import argparse
import json
import math
from pathlib import Path

import Part

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("mode", choices=["prepare", "verify"])
parser.add_argument("directory", type=Path)
args = parser.parse_args()
source = args.directory / "step-rework-source.step"
output = args.directory / "step-rework-result.step"
V = FreeCAD.Vector

if args.mode == "prepare":
    x, y, z = 42, 16, -6
    polygon = [V(x, y, z), V(x + 40, y, z), V(x + 40, y, z + 28), V(x, y, z + 12)]
    wedge = Part.Face(Part.makePolygon(polygon + polygon[:1])).extrude(V(0, 36, 0))
    block = Part.makeBox(24, 22, 8, V(-60, -10, 2))
    args.directory.mkdir(parents=True, exist_ok=True)
    Part.makeCompound([block, wedge]).exportStep(str(source))
else:
    def solids(path):
        shape = Part.Shape()
        shape.read(str(path))
        assert shape.isValid() and len(shape.Solids) == 2, f"Invalid or incomplete solid collection: {path}"
        return sorted(shape.Solids, key=lambda shape: shape.CenterOfMass.x)

    def bounds(solid):
        b = solid.optimalBoundingBox(False, False)
        return [b.XMin, b.YMin, b.ZMin, b.XMax, b.YMax, b.ZMax]

    original, reworked = solids(source), solids(output)
    for actual, reference in zip(reworked, original):
        assert max(abs(a-b) for a, b in zip(bounds(actual), bounds(reference))) < 0.0001
    assert abs(original[0].Volume - reworked[0].Volume) < 1e-6
    assert reworked[0].common(original[0]).Volume > original[0].Volume - 1e-6
    expected = math.pi * 9 * 5 + 6 * 5 * 3
    removed = original[1].Volume - reworked[1].Volume
    assert abs(removed - expected) < 0.01, (removed, expected)
    holes = [face.Surface for face in reworked[1].Faces if isinstance(face.Surface, Part.Cylinder)]
    assert any(abs(s.Radius - 3) < 1e-6 and
               abs(abs(s.Axis.dot(V(-.4, 0, 1).normalize())) - 1) < 1e-6 for s in holes)
    print(json.dumps({
        "freecad": FreeCAD.Version()[:3], "occ": Part.OCC_VERSION,
        "solidCount": len(reworked), "untouchedVolumeMm3": reworked[0].Volume,
        "machinedRemovalMm3": removed, "expectedRemovalMm3": expected,
        "boundsMm": [bounds(solid) for solid in reworked],
    }, indent=2))
