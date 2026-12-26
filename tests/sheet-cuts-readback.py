"""Check the three actual browser downloads with ezdxf."""
import json
import math
import sys
from pathlib import Path

import ezdxf
from ezdxf import path


def check(actual, expected):
    if isinstance(expected, (tuple, list)):
        assert len(actual) == len(expected), (actual, expected)
        for a, b in zip(actual, expected):
            check(a, b)
    else:
        assert math.isclose(actual, expected, abs_tol=1e-6, rel_tol=0), (actual, expected)


def read(filename, thickness, k, up, down, x_slot, clock, x_cut, y_cut, lines):
    file = ezdxf.readfile(filename)
    audit = file.audit()
    assert not audit.errors and not audit.fixes
    check(file.header["$INSUNITS"], 4)
    model = file.modelspace()
    for layer in ("CUT", "BEND_UP", "BEND_DOWN"):
        assert file.layers.has_entry(layer)
    polylines = list(model.query("LWPOLYLINE"))
    assert len(polylines) == 3
    assert all(entity.closed and entity.dxf.layer == "CUT" for entity in polylines)
    boundary, slot, cut = sorted(polylines, key=lambda p: (len(p), sum(abs(v[4]) for v in p)))
    allowance = [math.radians(abs(angle)) * (radius + k * thickness)
                 for angle, radius in [(up, 4), (down, 3)]]
    flat_start = 45 + allowance[0]
    end_start = flat_start + 24 + allowance[1]
    length = end_start + 26
    check(boundary.get_points("xy"), [(0, 0), (length, 0), (length, 60), (0, 60)])
    check(slot.get_points("b"), [(0,), (1,), (0,), (1,)])
    center = (flat_start + x_slot, 41)
    theta = math.radians(clock)
    u, v = (math.cos(theta), math.sin(theta)), (-math.sin(theta), math.cos(theta))
    expected_slot = [
        tuple(center[i] + s * 4 * u[i] + t * 2.5 * v[i] for i in range(2))
        for s, t in [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    ]
    check(slot.get_points("xy"), expected_slot)
    assert [graphic.dxftype() for graphic in slot.virtual_entities()] == ["LINE", "ARC", "LINE", "ARC"]
    for arc in [graphic for graphic in slot.virtual_entities() if graphic.dxftype() == "ARC"]:
        check(arc.dxf.radius, 2.5)
        check((arc.dxf.end_angle - arc.dxf.start_angle) % 360, 180)
    assert all(path.make_path(loop).is_closed for loop in polylines)
    reference = [(-4, -5), (4, -5), (2, -1), (4, 3), (0, 5), (-4, 3)]
    check(cut.get_points("xy"), [(end_start + x_cut + x, 30 + y_cut + y) for x, y in reference])
    circles = list(model.query("CIRCLE"))
    assert len(circles) == 1 and circles[0].dxf.layer == "CUT"
    check(tuple(circles[0].dxf.center), (12, 22, 0))
    check(circles[0].dxf.radius, 2.5)
    bends = list(model.query("LINE"))
    assert len(bends) == (2 if lines else 0)
    positions = [45 + allowance[0] / 2, flat_start + 24 + allowance[1] / 2]
    for index, line in enumerate(bends):
        assert line.dxf.layer == ("BEND_UP", "BEND_DOWN")[index]
        check(tuple(line.dxf.start), (positions[index], 0, 0))
        check(tuple(line.dxf.end), (positions[index], 60, 0))
    assert len(model) == 4 + len(bends)
    print(f"{filename.name} · 展开长 {length:.6f} mm · 槽中心 X={center[0]:.6f} mm · DXF 审计通过")
    return {"file": filename.name, "units": "mm", "length": length, "slotCenter": center,
            "slotWidth": 5, "slotLength": 13, "slotAngle": clock, "cutAnchor": (end_start + x_cut, 30 + y_cut),
            "bendLines": positions if lines else []}


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    rows = [
        read(directory / "original.dxf", 2, 0.42, 90, -55, 12, 25, 13, -9, True),
        read(directory / "revised.dxf", 3, 0.36, 62, -45, 14, -30, 15, -10, True),
        read(directory / "cut-only.dxf", 3, 0.36, 62, -45, 14, -30, 15, -10, False),
    ]
    (directory / "readback.json").write_text(json.dumps({"status": "passed", "ezdxf": ezdxf.__version__, "files": rows},
                                                        indent=2, ensure_ascii=False) + "\n")
