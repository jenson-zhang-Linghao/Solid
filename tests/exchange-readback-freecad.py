"""Verify the fixed v0.89 STEP exports using native FreeCAD, with dimensions in mm."""
import FreeCAD

import argparse
from collections import Counter
import json
import math
from pathlib import Path
import re

import Part

LENGTH_TOL = 0.01
VOLUME_REL_TOL = 0.0001
AXIS_TOL_DEG = 0.05
FACET_SEGMENTS = 32
FACET_SAG_TOL = 0.030
FACET_REL_TOL = 0.0065


def require(condition, message):
    if not condition:
        raise ValueError(message)


def close(label, actual, expected, tolerance):
    error = abs(actual - expected)
    require(error <= tolerance, f"{label}: measured {actual}, expected {expected} ± {tolerance}")
    return error


def distances(label, actual, expected, tolerance):
    require(len(actual) == len(expected), f"{label}: different coordinate counts")
    return max(close(label, a, b, tolerance) for a, b in zip(actual, expected))


def values(vector):
    return [vector.x, vector.y, vector.z]


def bounds(shape):
    box = shape.optimalBoundingBox(False, False)
    return [box.XMin, box.YMin, box.ZMin, box.XMax, box.YMax, box.ZMax]


def length_units(path):
    # Examine the units referenced by exported representation contexts. The
    # presence of an unrelated millimetre entity does not establish the scale.
    text = path.read_text(encoding="ascii")
    entries = dict(re.findall(r"(?m)^#(\d+)\s*=\s*([^;]+);", text))
    contexts = re.findall(r"GLOBAL_UNIT_ASSIGNED_CONTEXT\s*\(\s*\(([^()]*)\)\s*\)", text, re.I)
    require(contexts, f"{path.name}: no assigned unit context")
    for context in contexts:
        assigned = [entries.get(key, "") for key in re.findall(r"#(\d+)", context)]
        lengths = [unit for unit in assigned if re.search(r"\bLENGTH_UNIT\s*\(", unit, re.I)]
        require(len(lengths) == 1 and re.search(
            r"\bSI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)", lengths[0], re.I
        ), f"{path.name}: expected millimetres in each representation context, got {lengths}")
    schema = re.search(r"FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'", text)
    require(schema, f"{path.name}: missing FILE_SCHEMA")
    return {"lengthUnit": "mm", "unitContexts": len(contexts), "schema": schema[1]}


def read_solids(path, expected):
    units = length_units(path)
    shape = Part.read(str(path))
    require(not shape.isNull() and shape.isValid(), f"{path.name}: FreeCAD found an invalid B-rep")
    solids = sorted(shape.Solids, key=lambda item: bounds(item)[0])
    require(len(solids) == expected, f"{path.name}: expected {expected} solids, saw {len(solids)}")
    require(sum(len(item.Faces) for item in solids) == len(shape.Faces), f"{path.name}: residual non-solid faces")
    for solid in solids:
        require(solid.Volume > 0 and solid.Shells and all(s.isClosed() for s in solid.Shells),
                f"{path.name}: open shell or nonpositive signed volume")
    return solids, units


def solid_metrics(label, solid, expected_bounds):
    measured_bounds = bounds(solid)
    return {
        "boundsMm": measured_bounds,
        "dimensionsMm": [measured_bounds[i + 3] - measured_bounds[i] for i in range(3)],
        "maxExtentErrorMm": distances(label, measured_bounds, expected_bounds, LENGTH_TOL),
        "volumeMm3": solid.Volume,
        "faceTypes": dict(sorted(Counter(type(face.Surface).__name__ for face in solid.Faces).items())),
        "shellCount": len(solid.Shells),
    }


def verify_volume(label, actual, nominal, tolerance):
    relative = abs(actual / nominal - 1)
    require(relative <= tolerance, f"{label}: relative volume error {relative} exceeds {tolerance}")
    return relative


def axis_angle(actual, expected):
    # A bore axis is a line, so either sign describes the same axis. The
    # absolute placement and axial span below check which side a blind bore opens on.
    dot = abs(sum(a * b for a, b in zip(actual, expected))) / math.hypot(*actual)
    return math.degrees(math.acos(min(1, dot)))


def verify_bore(label, face, radius, centre, direction, span, *, cone=False):
    surface = face.Surface
    direction_actual = values(surface.Axis)
    angle = axis_angle(direction_actual, direction)
    close(label + " axis angle", angle, 0, AXIS_TOL_DEG)
    start = values(surface.Center)
    along = sum(p * d for p, d in zip(start, direction_actual))
    line_origin = [x - along * d for x, d in zip(start, direction_actual)]
    distances(label + " axis location", line_origin, centre, LENGTH_TOL)
    if cone:
        close(label + " half angle", math.degrees(abs(surface.SemiAngle)), 45, AXIS_TOL_DEG)
    else:
        close(label + " radius", surface.Radius, radius, LENGTH_TOL)
    axis = direction.index(1)
    face_bounds = bounds(face)
    axial_span = [face_bounds[axis], face_bounds[axis + 3]]
    distances(label + " axial span", axial_span, span, LENGTH_TOL)
    return {
        "name": label, "type": "cone" if cone else "cylinder",
        "axisDirection": direction_actual, "maxAxisAngleErrorDeg": angle, "axisLineOriginMm": line_origin,
        "axialSpanMm": axial_span,
        **({"semiAngleDeg": math.degrees(abs(surface.SemiAngle))} if cone else {"radiusMm": surface.Radius}),
    }


def analytic(path):
    (plate, block), units = read_solids(path, 2)
    plate_report = solid_metrics("drilled plate", plate, [-49, -3, 4, -1, 29, 18])
    block_report = solid_metrics("offset block", block, [21, -27, -7, 47, -9, 3])
    # Through shaft Ø8, countersink Ø14 at 45° half-angle on its final
    # 3 mm, plus a perpendicular blind Ø4 × 7 mm bore from the front.
    expected_plate = 48 * 32 * 14 - math.pi * (4 ** 2 * 11 + 3 / 3 * (7 ** 2 + 7 * 4 + 4 ** 2) + 2 ** 2 * 7)
    for data, nominal in [(plate_report, expected_plate), (block_report, 26 * 18 * 10)]:
        data["nominalVolumeMm3"] = nominal
        data["relativeVolumeError"] = verify_volume("analytic solid", data["volumeMm3"], nominal, VOLUME_REL_TOL)
    require(set(plate_report["faceTypes"]) == {"Plane", "Cylinder", "Cone"}, "plate has unexpected surface types")
    require(block_report["faceTypes"] == {"Plane": 6}, "calibration block has unexpected faces")
    cylinders = sorted((f for f in plate.Faces if isinstance(f.Surface, Part.Cylinder)), key=lambda f: f.Surface.Radius)
    cones = [f for f in plate.Faces if isinstance(f.Surface, Part.Cone)]
    require(len(cylinders) == 2 and len(cones) == 1, "expected two cylindrical bores and one countersink")
    bores = [
        verify_bore("side blind bore", cylinders[0], 2, [-13, 0, 10], [0, 1, 0], [-3, 4]),
        verify_bore("through bore", cylinders[1], 4, [-29, 17, 0], [0, 0, 1], [4, 15]),
        verify_bore("countersink", cones[0], 7, [-29, 17, 0], [0, 0, 1], [15, 18], cone=True),
    ]
    close("countersink mouth diameter", bounds(cones[0])[3] - bounds(cones[0])[0], 14, LENGTH_TOL)
    return {
        **units, "representation": "analytic-brep", "solidCount": 2, "closed": True,
        "solids": [plate_report, block_report], "holeAxes": bores,
        "tolerances": {"lengthMm": LENGTH_TOL, "relativeVolume": VOLUME_REL_TOL, "axisAngleDeg": AXIS_TOL_DEG},
    }


def faceted(path):
    (solid,), units = read_solids(path, 1)
    metrics = solid_metrics("faceted tube", solid, [9, 25, -14, 49, 37, -2])
    require(metrics["faceTypes"] == {"Plane": 8 * FACET_SEGMENTS}, "expected triangular planar facets")
    require(all(len(f.Vertexes) == 3 for f in solid.Faces), "at least one STEP face is not a triangle")
    ideal = math.pi * (6 ** 2 - 4 ** 2) * 40
    polygon_volume = FACET_SEGMENTS / 2 * math.sin(math.tau / FACET_SEGMENTS) * (6 ** 2 - 4 ** 2) * 40
    relative = verify_volume("ideal circular tube", solid.Volume, ideal, FACET_REL_TOL)
    mesh_error = verify_volume("32-sided tube", solid.Volume, polygon_volume, VOLUME_REL_TOL)
    # Cap triangulation contains diagonals between vertices on the same ring.
    # Measure polygon chords only where the cylindrical wall meets the cap.
    wall_edges = [
        tuple(v.Point for v in edge.Vertexes)
        for face in solid.Faces if max(v.Point.x for v in face.Vertexes) - min(v.Point.x for v in face.Vertexes) > 1
        for edge in face.Edges
    ]
    rings = []
    for x in (9, 49):
        for radius in (4, 6):
            def on_ring(point):
                return abs(point.x - x) < LENGTH_TOL and abs(math.hypot(point.y - 31, point.z + 8) - radius) < LENGTH_TOL

            points = [v.Point for v in solid.Vertexes if on_ring(v.Point)]
            require(len(points) == FACET_SEGMENTS, f"x={x} radius={radius}: incomplete ring")
            centre = [sum(p[i] for p in points) / len(points) for i in range(3)]
            distances("faceted ring centre", centre, [x, 31, -8], LENGTH_TOL)
            max_radial_error = max(close("faceted ring vertex", math.hypot(p.y - centre[1], p.z - centre[2]),
                                         radius, LENGTH_TOL) for p in points)
            chords = {
                tuple(sorted(tuple(values(p)) for p in edge)): edge
                for edge in wall_edges if len(edge) == 2 and all(on_ring(p) for p in edge)
            }.values()
            require(len(chords) == FACET_SEGMENTS, f"x={x} radius={radius}: incomplete ring edges")
            degree = Counter(tuple(values(p)) for chord in chords for p in chord)
            require(len(degree) == FACET_SEGMENTS and all(n == 2 for n in degree.values()),
                    f"x={x} radius={radius}: ring edges are not a closed contour")
            sag = max(radius - math.hypot((a.y + b.y) / 2 - centre[1], (a.z + b.z) / 2 - centre[2])
                      for a, b in chords)
            close("radial facet chord deviation", sag, 0, FACET_SAG_TOL)
            rings.append({"centreMm": centre, "nominalRadiusMm": radius, "segments": len(chords),
                          "maxVertexRadialErrorMm": max_radial_error, "maxChordSagMm": sag})
    inner = [entry["centreMm"] for entry in rings if entry["nominalRadiusMm"] == 4]
    direction = [b - a for a, b in zip(*inner)]
    angle = axis_angle(direction, [1, 0, 0])
    close("faceted lumen axis", angle, 0, AXIS_TOL_DEG)
    require(not solid.isInside(FreeCAD.Vector(29, 31, -8), 1e-7, False) and
            solid.isInside(FreeCAD.Vector(29, 36, -8), 1e-7, False),
            "the imported facets must have an open lumen and closed material walls")
    return {
        **units, "representation": "faceted-brep", "solidCount": 1, "closed": True, "solids": [metrics],
        "rings": rings, "derivedLumenAxis": {"axisDirection": [v / math.hypot(*direction) for v in direction],
                                              "axisAngleErrorDeg": angle, "endCentresMm": inner},
        "idealVolumeMm3": ideal, "polygonVolumeMm3": polygon_volume, "relativeIdealVolumeError": relative,
        "relativePolygonVolumeError": mesh_error, "maxChordSagMm": max(r["maxChordSagMm"] for r in rings),
        "tolerances": {"lengthMm": LENGTH_TOL, "maxChordSagMm": FACET_SAG_TOL, "relativeIdealVolume": FACET_REL_TOL,
                       "relativePolygonVolume": VOLUME_REL_TOL, "axisAngleDeg": AXIS_TOL_DEG},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    result = {
        "reader": "FreeCAD", "version": ".".join(FreeCAD.Version()[:3]), "kernel": Part.OCC_VERSION,
        "samples": {},
    }
    for name, verify in [("analytic.step", analytic), ("faceted.step", faceted)]:
        try:
            result["samples"][name] = {"status": "passed", **verify(args.directory / name)}
        except Exception as exc:
            result["samples"][name] = {"status": "failed", "error": str(exc)}
    args.report.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return 1 if any(row["status"] != "passed" for row in result["samples"].values()) else 0


if __name__ == "__main__":
    raise SystemExit(main())
