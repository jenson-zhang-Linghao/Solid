"""FreeCAD readback of the v0.93 launch workflow fixtures."""
import FreeCAD

import json
import math
import sys
from pathlib import Path

import Part


def near(actual, expected, tolerance=0.003):
    assert abs(actual - expected) <= tolerance, (actual, expected)


def read(filename, solids):
    shape = Part.read(str(filename))
    assert len(shape.Solids) == solids, (filename, len(shape.Solids))
    assert shape.isValid() and all(item.isClosed() for item in shape.Solids), filename
    return shape


def material(solid, point, expected):
    assert solid.isInside(FreeCAD.Vector(*point), 1e-5, False) == expected, point


def surfaces(solid):
    return {type(face.Surface).__name__ for face in solid.Faces}


def audit(directory):
    exports = json.loads((directory / "exports.json").read_text())["records"]
    results = {}
    for record in exports:
        name = record["file"]
        shape = read(directory / name, record["solids"])
        near(shape.Volume, record["volume"])
        result = results[name] = {"solids": len(shape.Solids), "volume": shape.Volume}
        if name == "fillets.step":
            cylinder, block = sorted(shape.Solids, key=lambda solid: solid.BoundBox.XMin)
            assert "Toroid" in surfaces(cylinder), surfaces(cylinder)
            assert "Sphere" in surfaces(block), surfaces(block)
            near(cylinder.optimalBoundingBox().XMin, -21)
            near(block.BoundBox.XLength, 30)
            assert any(type(face.Surface).__name__ == "Toroid" and
                       abs(face.Surface.MinorRadius - 1.1) < 1e-6 for face in cylinder.Faces)
            assert any(type(face.Surface).__name__ == "Sphere" and
                       abs(face.Surface.Radius - 2) < 1e-6 for face in block.Faces)
            result["analyticalSurfaces"] = [sorted(surfaces(cylinder)), sorted(surfaces(block))]
        elif name == "spatial.step":
            cut, loft = sorted(shape.Solids, key=lambda solid: solid.BoundBox.XMin)
            result["sweepRemoval"] = 36000 - cut.Volume
            assert 1450 < result["sweepRemoval"] < 1750
            material(cut, (0, -4, 9), False)
            material(cut, (0, 12, 9), True)
            for z in (1, 12.5, 24):
                material(loft, (70, 0, z), False)
                material(loft, (80, 0, z), False)
                material(loft, (75, 6, z), True)
            near(loft.BoundBox.ZLength, 25)
            result["channels"] = 2
        elif name == "junction-ribs.step":
            shell = shape.Solids[0]
            near(shell.BoundBox.ZLength, 32)
            material(shell, (-14, -9, 5), True)
            material(shell, (13, 4, 5), False)
            material(shell, (-18, 12, 6), False)
            result["crossRibAndClearBore"] = True
        print(name, "封闭实体", len(shape.Solids), "FreeCAD 体积", round(shape.Volume, 6))
    machining = read(directory / "step-rework-result.step", 2)
    small, wedge = sorted(machining.Solids, key=lambda solid: solid.Volume)
    near(small.Volume, 4224, 1e-6)
    removals = [math.pi * 9 * 5, 90, math.pi * 4 * 6]
    near(wedge.Volume, 28800 - sum(removals), 1e-5)
    material(wedge, (69, 18, -1), False)
    material(wedge, (69, 23, -1), True)
    result = {"solids": 2, "volume": machining.Volume, "unchangedStock": small.Volume,
              "totalRemoved": 28800 - wedge.Volume, "expectedRemovals": removals}
    cylinders = [face.Surface for face in wedge.Faces if type(face.Surface).__name__ == "Cylinder"]
    assert any(abs(s.Radius - 3) < 1e-5 and abs(abs(s.Axis.z) - (1 / math.sqrt(1.16))) < 1e-5 for s in cylinders)
    assert any(abs(s.Radius - 2) < 1e-5 and abs(abs(s.Axis.y) - 1) < 1e-5 for s in cylinders)
    results["step-rework-result.step"] = result
    print("step-rework-result.step · 两个实体、跨面孔轴和切除总量通过", round(sum(removals), 6))
    return {"status": "passed", "freecad": ".".join(FreeCAD.Version()[:3]), "files": results}


if __name__ == "__main__":
    target = Path(sys.argv[1])
    report = target / "readback.json"
    try:
        result = audit(target)
    except Exception as error:
        report.write_text(json.dumps({"status": "failed", "error": str(error)}, ensure_ascii=False) + "\n")
        raise
    report.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
