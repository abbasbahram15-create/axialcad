"""Deterministic DXF/DWG test fixtures for AxialCad.

Run with the tooling venv (ezdxf 1.4.5):
    C:\\Users\\pc\\AxialumeCAD\\tooling\\.qa\\Scripts\\python.exe make_fixtures.py

Writes into ./fixtures (and ./fixtures/malformed) next to this file, plus
fixtures/expected.json. Expected values are computed from formulas in this
script, not read back from the generated files. Only the fixtures folder is
written to.
"""
import hashlib
import json
import math
import os
import random
import re

import ezdxf
from ezdxf import const
from ezdxf.math import Vec2, Vec3
from ezdxf.render.mleader import ConnectionSide

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "fixtures")
MAL = os.path.join(OUT, "malformed")
FIXED_JULIAN_TIME = 2460000.5
FIXED_GUID_A = "{6E1B2C3D-0000-4000-8000-00000000A001}"
FIXED_GUID_B = "{6E1B2C3D-0000-4000-8000-00000000A002}"

EXPECTED = {"ezdxf_version": ezdxf.__version__, "generator": "app/tests/make_fixtures.py", "files": {}}
NOTES = []


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------
class Tally:
    """Wraps a layout and counts the entity types created through add_* calls."""

    def __init__(self, layout, counts):
        self._layout = layout
        self._counts = counts

    def __getattr__(self, name):
        attr = getattr(self._layout, name)
        if not (name.startswith("add_") and callable(attr)):
            return attr

        def call(*args, **kwargs):
            ret = attr(*args, **kwargs)
            if "dim" in name:
                kind = "DIMENSION"
            elif "multileader" in name:
                kind = "MULTILEADER"
            elif name == "add_polyface":
                kind = "POLYLINE"
            else:
                kind = ret.dxftype()
            self._counts[kind] = self._counts.get(kind, 0) + 1
            return ret

        return call


def new_doc(version):
    doc = ezdxf.new(version, setup=True)
    h = doc.header
    h["$FINGERPRINTGUID"] = FIXED_GUID_A
    h["$VERSIONGUID"] = FIXED_GUID_B
    for key in ("$TDCREATE", "$TDUPDATE"):
        try:
            h[key] = FIXED_JULIAN_TIME
        except Exception as exc:  # keep going, but record it
            NOTES.append(f"could not pin {key}: {exc}")
    return doc


def poly_area(pts):
    """Shoelace formula for a simple polygon."""
    s = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2.0


def simpson(f, a, b, n=4000):
    h = (b - a) / n
    s = f(a) + f(b)
    for i in range(1, n):
        s += (4 if i % 2 else 2) * f(a + i * h)
    return s * h / 3.0


PIN_NUMERIC = {
    "$TDCREATE": str(FIXED_JULIAN_TIME), "$TDUCREATE": str(FIXED_JULIAN_TIME),
    "$TDUPDATE": str(FIXED_JULIAN_TIME), "$TDUUPDATE": str(FIXED_JULIAN_TIME),
    "$TDINDWG": "0.0", "$TDUSRTIMER": "0.0",
}
PIN_TEXT = {"$FINGERPRINTGUID": FIXED_GUID_A, "$VERSIONGUID": FIXED_GUID_B}


def pin_header(path):
    """ezdxf rewrites the $TD* times and $VERSIONGUID on save; pin them after writing.

    The group pairs are "  9 / name", "  40 or 2 / value"; only the value line changes,
    so the line count and layout stay the same.
    """
    with open(path, "rb") as fh:
        text = fh.read().decode("utf-8")
    # ezdxf writes "1.4.5 @ <wall-clock time>" as a comment record; pin it too
    text = re.sub(r"(\d+\.\d+\.\d+ @ )\d{4}-\d{2}-\d{2}T\S+", r"\g<1>2000-01-01T00:00:00+00:00", text)
    lines = text.split("\n")
    for i, raw in enumerate(lines[:-2]):
        name = raw.rstrip("\r")
        if name in PIN_NUMERIC or name in PIN_TEXT:
            value = PIN_NUMERIC.get(name, PIN_TEXT.get(name))
            ending = "\r" if lines[i + 2].endswith("\r") else ""
            lines[i + 2] = value + ending
    with open(path, "wb") as fh:
        fh.write("\n".join(lines).encode("utf-8"))


def save(doc, name):
    path = os.path.join(OUT, name)
    doc.saveas(path)
    pin_header(path)
    return path


def sha256(path):
    with open(path, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


# --------------------------------------------------------------------------
# 1. plan-mm.dxf
# --------------------------------------------------------------------------
def build_plan_mm():
    doc = new_doc("R2018")
    doc.header["$INSUNITS"] = 4
    doc.header["$LTSCALE"] = 0.5
    for lt, pattern in (("DASHED", "A,0.5,-0.25"), ("CENTER", "A,1.25,-0.25,0.25,-0.25")):
        if not doc.linetypes.has_entry(lt):
            doc.linetypes.add(lt, pattern=pattern, description=lt)
    for name, color in (("WALLS", 1), ("DOORS", 3), ("WINDOWS", 4), ("DIM", 2),
                        ("ANNOT", 7), ("HATCH", 8), ("FURN", 6)):
        doc.layers.add(name, color=color)
    doc.layers.add("CONSTR", color=5, linetype="CENTER")

    chair = doc.blocks.new("CHAIR")
    chair.add_circle((0, 0), 200)
    chair.add_line((-200, -200), (200, -200))

    furn = doc.blocks.new("FURNITURE")
    furn.add_line((0, 0), (1000, 0))
    furn.add_blockref("CHAIR", (500, 400))  # nested block

    door = doc.blocks.new("DOOR")
    door.add_line((0, 0), (900, 0))
    door.add_arc((0, 0), 900, 0, 90)
    door.add_attdef("DOORNO", insert=(0, -150), text="D?", dxfattribs={"height": 100})

    counts = {}
    msp = Tally(doc.modelspace(), counts)

    # room: closed 4000 x 3000 mm polyline on WALLS
    room = [(0, 0), (4000, 0), (4000, 3000), (0, 3000)]
    msp.add_lwpolyline(room, format="xy", close=True, dxfattribs={"layer": "WALLS"})
    # diagonal, length 5000 on CONSTR
    msp.add_line((0, 0), (4000, 3000), dxfattribs={"layer": "CONSTR"})
    # dashed line on CONSTR (linetype DASHED on the entity, ltscale 2)
    msp.add_line((4000, 500), (6000, 500), dxfattribs={"layer": "CONSTR", "linetype": "DASHED", "ltscale": 2.0})
    # door leaf + swing arc r=900, hinge (1000,0), sweep 0..90 deg
    msp.add_line((1000, 0), (1000, 900), dxfattribs={"layer": "DOORS"})
    msp.add_arc((1000, 0), 900, 0, 90, dxfattribs={"layer": "DOORS"})
    # two window lines on the left wall
    msp.add_line((0, 1000), (0, 2000), dxfattribs={"layer": "WINDOWS"})
    msp.add_line((150, 1000), (150, 2000), dxfattribs={"layer": "WINDOWS"})
    # true colour line (RGB 255,128,0) on ANNOT
    msp.add_line((0, 3500), (4000, 3500), dxfattribs={"layer": "ANNOT", "true_color": 0xFF8000})

    # TEXT with %%c, MTEXT with \P, font switch and %%c
    msp.add_text("Living room %%c50", dxfattribs={"layer": "ANNOT", "height": 200, "insert": (500, 1500)})
    msp.add_mtext(r"Kitchen\P{\fArial|b1;Bold} area %%c", dxfattribs={
        "layer": "ANNOT", "char_height": 200, "insert": (500, 2500)})

    # DOOR block inserts: plain, rotated, mirrored, non-uniform, mirrored+non-uniform+rotated
    door_specs = [
        ("D1", (1000, 0), {}),
        ("D2", (2500, 3000), {"rotation": 180}),
        ("D3", (0, 1500), {"rotation": 90}),
        ("D4", (4000, 1500), {"xscale": -1}),
        ("D5", (6000, 0), {"xscale": 1.5, "yscale": 0.5}),
        ("D6", (6000, 3000), {"xscale": -2, "yscale": 2, "rotation": 45}),
    ]
    door_records = []
    for tag, ins, attrs in door_specs:
        attribs = {"layer": "DOORS"}
        attribs.update(attrs)
        ref = msp.add_blockref("DOOR", ins, dxfattribs=attribs)
        ref.add_attrib("DOORNO", tag, insert=(0, -150))
        door_records.append({"tag": tag, "insert": list(ins), **attrs})
    # nested block insert
    msp.add_blockref("FURNITURE", (2500, 500), dxfattribs={"layer": "FURN"})

    # hatches: ANSI31 with island (net 11 m2), solid on small square (0.25 m2)
    island = [(1000, 1000), (2000, 1000), (2000, 2000), (1000, 2000)]
    pat = msp.add_hatch(color=7, dxfattribs={"layer": "HATCH"})
    pat.paths.add_polyline_path(room, is_closed=True,
                                flags=const.BOUNDARY_PATH_EXTERNAL | const.BOUNDARY_PATH_OUTERMOST)
    pat.paths.add_polyline_path(island, is_closed=True, flags=const.BOUNDARY_PATH_DEFAULT)
    pat.set_pattern_fill("ANSI31", scale=50.0, angle=45.0)

    small = [(5000, 0), (5500, 0), (5500, 500), (5000, 500)]
    solid = msp.add_hatch(color=2, dxfattribs={"layer": "HATCH"})
    solid.paths.add_polyline_path(small, is_closed=True, flags=const.BOUNDARY_PATH_EXTERNAL)
    solid.set_solid_fill(color=2)

    room_area = poly_area(room)
    island_area = poly_area(island)
    small_area = poly_area(small)
    diag = math.hypot(4000, 3000)
    arc_len = 900 * math.radians(90)

    path = save(doc, "plan-mm.dxf")
    EXPECTED["files"]["plan-mm.dxf"] = {
        "dxfversion": "AC1032",
        "insunits": 4,
        "units": "mm",
        "ltscale": 0.5,
        "layers": {"WALLS": 1, "DOORS": 3, "WINDOWS": 4, "DIM": 2, "ANNOT": 7,
                   "HATCH": 8, "FURN": 6, "CONSTR": 5},
        "layer_linetype": {"CONSTR": "CENTER"},
        "linetypes_present": ["CENTER", "DASHED"],
        "entity_counts_modelspace": counts,
        "room_closed_lwpolyline": {"vertices": room, "area_mm2": room_area, "area_m2": room_area / 1e6},
        "diagonal_line": {"start": [0, 0], "end": [4000, 3000], "length": diag},
        "door_arc": {"center": [1000, 0], "radius": 900, "sweep_deg": 90, "length": arc_len},
        "true_color_line": {"layer": "ANNOT", "true_color_int": 0xFF8000, "true_color_hex": "#FF8000"},
        "dashed_line": {"layer": "CONSTR", "linetype": "DASHED", "ltscale": 2.0},
        "text": {"raw": "Living room %%c50", "rendered": "Living room \u00d850", "height": 200},
        "mtext": {"raw": r"Kitchen\P{\fArial|b1;Bold} area %%c",
                  "plain": "Kitchen\nBold area %%c",
                  "note": "MTEXT does not decode %%c; it stays literal"},
        "door_block": {"name": "DOOR", "attdef_tag": "DOORNO", "insert_count": len(door_specs),
                       "attrib_count": len(door_specs), "inserts": door_records},
        "nested_block": {"outer": "FURNITURE", "inner": "CHAIR", "outer_insert": [2500, 500]},
        "hatches": {
            "ansi31_with_island": {"outer_area_mm2": room_area, "island_area_mm2": island_area,
                                   "net_area_mm2": room_area - island_area,
                                   "net_area_m2": (room_area - island_area) / 1e6,
                                   "pattern": "ANSI31"},
            "solid": {"area_mm2": small_area, "area_m2": small_area / 1e6},
        },
        "room_area_m2_target": 12.0,
    }
    return path


# --------------------------------------------------------------------------
# 2. curves.dxf
# --------------------------------------------------------------------------
def build_curves():
    doc = new_doc("R2018")
    doc.header["$INSUNITS"] = 4
    counts = {}
    msp = Tally(doc.modelspace(), counts)

    r_circle = 100.0
    msp.add_circle((0, 0), r_circle)
    # arc crossing 0 degrees: -30 .. +30
    msp.add_arc((300, 0), 100, -30, 30)
    # ellipse a=200 (major axis length), b=100 (ratio 0.5)
    a, b = 200.0, 100.0
    msp.add_ellipse((600, 0), major_axis=(a, 0, 0), ratio=0.5)
    # elliptical arc, upper half (0 .. pi)
    msp.add_ellipse((1000, 0), major_axis=(a, 0, 0), ratio=0.5, start_param=0, end_param=math.pi)
    # bulged polyline stadium: rect 1000 x 1000 with semicircle ends r=500
    stadium = [(500, 0, 0), (1500, 0, 1), (1500, 1000, 0), (500, 1000, 1)]
    msp.add_lwpolyline(stadium, format="xyb", close=True)
    # rational spline (weights) and fit-point spline
    cps = [(0, 2000), (300, 2400), (600, 2000), (900, 2400), (1200, 2000)]
    msp.add_rational_spline(cps, weights=[1.0, 0.5, 1.0, 2.0, 1.0], degree=3)
    msp.add_spline(fit_points=[(0, 3000), (400, 3300), (800, 3000), (1200, 3300), (1600, 3000)], degree=3)
    msp.add_point((-500, -500))
    msp.add_ray((-700, 700), (1, 0))
    msp.add_xline((-700, -700), (0, 1))

    stadium_area = 1000 * 1000 + math.pi * 500 ** 2
    stadium_perim = 2 * 1000 + 2 * math.pi * 500
    ell_perim = simpson(lambda t: math.sqrt((a * math.sin(t)) ** 2 + (b * math.cos(t)) ** 2), 0, 2 * math.pi)
    ell_arc_len = simpson(lambda t: math.sqrt((a * math.sin(t)) ** 2 + (b * math.cos(t)) ** 2), 0, math.pi)

    path = save(doc, "curves.dxf")
    EXPECTED["files"]["curves.dxf"] = {
        "dxfversion": "AC1032", "insunits": 4, "units": "mm",
        "entity_counts_modelspace": counts,
        "circle": {"center": [0, 0], "radius": r_circle, "area": math.pi * r_circle ** 2,
                   "circumference": 2 * math.pi * r_circle},
        "arc_crossing_zero": {"center": [300, 0], "radius": 100, "start_deg": -30, "end_deg": 30,
                              "length": 100 * math.radians(60)},
        "ellipse": {"center": [600, 0], "major_axis_length": a, "minor_axis_length": b, "ratio": 0.5,
                    "area": math.pi * a * b, "perimeter_numeric": ell_perim},
        "elliptical_arc": {"center": [1000, 0], "start_param": 0, "end_param_rad": math.pi,
                           "length_numeric": ell_arc_len},
        "bulged_stadium_lwpolyline": {"vertices_xyb": stadium, "area": stadium_area,
                                      "perimeter": stadium_perim, "semicircle_radius": 500},
        "rational_spline": {"control_points": cps, "weights": [1.0, 0.5, 1.0, 2.0, 1.0], "degree": 3},
        "fit_point_spline": {"fit_point_count": 5, "degree": 3},
        "point": [-500, -500],
        "ray": {"start": [-700, 700], "direction": [1, 0]},
        "xline": {"start": [-700, -700], "direction": [0, 1]},
    }
    return path


# --------------------------------------------------------------------------
# 3. dims.dxf
# --------------------------------------------------------------------------
def build_dims():
    doc = new_doc("R2018")
    doc.header["$INSUNITS"] = 4
    counts = {}
    msp = Tally(doc.modelspace(), counts)
    dims = []

    d = msp.add_linear_dim(base=(0, -500), p1=(0, 0), p2=(3000, 0), angle=0)
    d.render()
    dims.append({"type": "linear_rot0", "expected_measurement": 3000.0})
    d = msp.add_linear_dim(base=(5500, 0), p1=(5000, 0), p2=(5000, 2000), angle=90)
    d.render()
    dims.append({"type": "linear_rot90", "expected_measurement": 2000.0})
    d = msp.add_aligned_dim(p1=(0, 3000), p2=(1200, 4000), distance=300)
    d.render()
    dims.append({"type": "aligned", "expected_measurement": math.hypot(1200, 1000)})
    d = msp.add_angular_dim_2l(base=(8000, 1500), line1=((8000, 0), (9000, 0)), line2=((8000, 0), (8000, 1000)))
    d.render()
    dims.append({"type": "angular_2line", "expected_measurement_deg": 90.0})
    d = msp.add_angular_dim_3p(base=(12000, 1500), center=(12000, 0), p1=(13000, 0), p2=(12000, 1000))
    d.render()
    dims.append({"type": "angular_3point", "expected_measurement_deg": 90.0})
    d = msp.add_radius_dim(center=(0, 6000), radius=800, angle=45)
    d.render()
    dims.append({"type": "radius", "radius": 800.0})
    d = msp.add_diameter_dim(center=(4000, 6000), radius=400, angle=45)
    d.render()
    dims.append({"type": "diameter", "diameter": 800.0})
    d = msp.add_ordinate_dim(feature_location=(2000, 7000), offset=(0, 500), dtype=1)
    d.render()
    dims.append({"type": "ordinate_y", "feature_location": [2000, 7000]})

    msp.add_leader([(0, -2000), (500, -2500), (1500, -2500)], dxfattribs={"layer": "0"})
    mleader = msp.add_multileader_mtext("Standard")
    mleader.set_content("Wall type W1")
    mleader.add_leader_line(ConnectionSide.left, [Vec2(2500, -2000)])
    mleader.build(Vec2(2500, -2100))

    path = save(doc, "dims.dxf")
    EXPECTED["files"]["dims.dxf"] = {
        "dxfversion": "AC1032", "insunits": 4, "units": "mm",
        "entity_counts_modelspace": counts,
        "dimensions": dims,
        "leader": {"vertices": [[0, -2000], [500, -2500], [1500, -2500]]},
        "multileader": {"content": "Wall type W1", "insert": [2500, -2100]},
        "note": "DIMENSION count includes the 8 dims; each was .render()ed (anonymous block).",
    }
    return path


# --------------------------------------------------------------------------
# 4. arabic.dxf / arabic-r2000.dxf
# --------------------------------------------------------------------------
ARABIC_TEXT = "مرحبا بالعالم"
SORANI_TEXT = "سڵاو، بەخێربێن بۆ جیهان"
ARABIC_MTEXT = "مخطط الطابق\\Pنموذج الغرفة"
SORANI_MTEXT = "نەخشەی نهۆم\\P{\\fArial|b1;ئەم دیوارە}"
ARABIC_LAYER = "جدران-الطابق"
SORANI_LAYER = "دیوارەکان"


def build_arabic(version, name):
    doc = new_doc(version)
    doc.header["$INSUNITS"] = 4
    doc.layers.add(ARABIC_LAYER, color=1)
    doc.layers.add(SORANI_LAYER, color=3)
    counts = {}
    msp = Tally(doc.modelspace(), counts)
    msp.add_text(ARABIC_TEXT, dxfattribs={"layer": ARABIC_LAYER, "height": 250, "insert": (0, 0)})
    msp.add_text(SORANI_TEXT, dxfattribs={"layer": SORANI_LAYER, "height": 250, "insert": (0, 500)})
    msp.add_mtext(ARABIC_MTEXT, dxfattribs={"layer": ARABIC_LAYER, "char_height": 250, "insert": (0, 1000)})
    msp.add_mtext(SORANI_MTEXT, dxfattribs={"layer": SORANI_LAYER, "char_height": 250, "insert": (0, 1500)})
    path = save(doc, name)
    return path, {
        "dxfversion": "AC1032" if version == "R2018" else "AC1015",
        "encoding_note": "R2018 is UTF-8; R2000 is written with \\U+XXXX escapes by ezdxf" if version != "R2018" else "UTF-8",
        "insunits": 4,
        "layers": {ARABIC_LAYER: 1, SORANI_LAYER: 3},
        "entity_counts_modelspace": counts,
        "strings": {
            "text_arabic": ARABIC_TEXT, "text_sorani": SORANI_TEXT,
            "mtext_arabic": ARABIC_MTEXT, "mtext_sorani": SORANI_MTEXT,
        },
    }


# --------------------------------------------------------------------------
# 5. mirrored-ocs.dxf
# --------------------------------------------------------------------------
def build_mirrored_ocs():
    doc = new_doc("R2018")
    doc.header["$INSUNITS"] = 4
    counts = {}
    msp = Tally(doc.modelspace(), counts)
    neg_z = (0, 0, -1)
    tilt = (1, 2, 3)
    samples = {}

    arc1 = msp.add_arc((100, 100, 0), 50, 0, 90, dxfattribs={"extrusion": neg_z})
    circ1 = msp.add_circle((300, 100, 0), 40, dxfattribs={"extrusion": neg_z})
    poly1 = msp.add_lwpolyline([(400, 100, 0), (500, 100, 1), (500, 200, 0), (400, 200, 0)],
                               format="xyb", close=True, dxfattribs={"extrusion": neg_z})
    arc2 = msp.add_arc((1000, 0, 0), 60, 0, 180, dxfattribs={"extrusion": tilt})
    poly2 = msp.add_lwpolyline([(1200, 0, 0), (1300, 0, 0.5), (1300, 100, 0)],
                               format="xyb", dxfattribs={"extrusion": tilt})
    circ2 = msp.add_circle((1500, 0, 0), 30, dxfattribs={"extrusion": tilt})

    def wcs_entry(label, ent, local_points):
        ocs = ent.ocs()
        return {
            "entity": label,
            "extrusion": list(ent.dxf.extrusion),
            "ocs_x_axis_wcs": [round(v, 9) for v in ocs.ux],
            "ocs_y_axis_wcs": [round(v, 9) for v in ocs.uy],
            "wcs_points": {k: [round(v, 9) for v in ocs.to_wcs(Vec3(p))] for k, p in local_points.items()},
        }

    def arc_pts(ent):
        c = Vec3(ent.dxf.center)
        r = ent.dxf.radius
        s = math.radians(ent.dxf.start_angle)
        e = math.radians(ent.dxf.end_angle)
        return {
            "center": c,
            "start": c + Vec3(r * math.cos(s), r * math.sin(s), 0),
            "end": c + Vec3(r * math.cos(e), r * math.sin(e), 0),
        }

    samples["arc_negz"] = wcs_entry("ARC extrusion (0,0,-1)", arc1, arc_pts(arc1))
    samples["circle_negz"] = wcs_entry("CIRCLE extrusion (0,0,-1)", circ1, {"center": Vec3(circ1.dxf.center)})
    samples["lwpolyline_negz"] = wcs_entry("LWPOLYLINE extrusion (0,0,-1)", poly1,
                                           {"v0": Vec3(400, 100, 0), "v1": Vec3(500, 100, 0)})
    samples["arc_tilt"] = wcs_entry("ARC extrusion (1,2,3)", arc2, arc_pts(arc2))
    samples["lwpolyline_tilt"] = wcs_entry("LWPOLYLINE extrusion (1,2,3)", poly2,
                                           {"v0": Vec3(1200, 0, 0), "v1": Vec3(1300, 0, 0)})
    samples["circle_tilt"] = wcs_entry("CIRCLE extrusion (1,2,3)", circ2, {"center": Vec3(circ2.dxf.center)})

    # hand check for (0,0,-1): ezdxf's arbitrary-axis rule gives x-axis (-1,0,0), y-axis (0,1,0),
    # so local (100,100,0) maps to WCS (-100,100,0). Used as a cross-check against the ocs() result.
    hand_check = {"arc_center_local": [100, 100, 0], "expected_wcs_by_hand": [-100, 100, 0]}

    path = save(doc, "mirrored-ocs.dxf")
    EXPECTED["files"]["mirrored-ocs.dxf"] = {
        "dxfversion": "AC1032", "insunits": 4, "units": "mm",
        "entity_counts_modelspace": counts,
        "wcs_samples_from_ezdxf_ocs": samples,
        "hand_check_negz": hand_check,
        "note": "wcs_points computed with ezdxf Entity.ocs().to_wcs() as specified; the hand check is an independent cross-check.",
    }
    return path


# --------------------------------------------------------------------------
# 6. three-d.dxf
# --------------------------------------------------------------------------
BOX_V = [(0, 0, 0), (100, 0, 0), (100, 200, 0), (0, 200, 0),
         (0, 0, 300), (100, 0, 300), (100, 200, 300), (0, 200, 300)]
BOX_F = [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]


def shift(p, dx):
    return (p[0] + dx, p[1], p[2])


def build_three_d():
    doc = new_doc("R2018")
    doc.header["$INSUNITS"] = 4
    counts = {}
    msp = Tally(doc.modelspace(), counts)

    # 3DFACE box at origin
    for f in BOX_F:
        pts = [BOX_V[i] for i in f]
        msp.add_3dface(pts)

    # polyface mesh box at x+300
    pf = msp.add_polyface()
    pf.append_faces([[shift(BOX_V[i], 300) for i in f] for f in BOX_F])

    # MESH entity box at x+600
    mesh = msp.add_mesh()
    with mesh.edit_data() as data:
        data.vertices = [shift(v, 600) for v in BOX_V]
        data.faces = [list(f) for f in BOX_F]

    # 3D polyline at x+900
    pl_pts = [(900, 0, 0), (1000, 0, 0), (1000, 200, 0), (1000, 200, 300)]
    msp.add_polyline3d(pl_pts)

    box_bbox = {"min": [0, 0, 0], "max": [100, 200, 300]}
    box_vol = 100 * 200 * 300
    path = save(doc, "three-d.dxf")
    EXPECTED["files"]["three-d.dxf"] = {
        "dxfversion": "AC1032", "insunits": 4, "units": "mm",
        "entity_counts_modelspace": counts,
        "box_dimensions": [100, 200, 300],
        "box_volume_mm3": box_vol,
        "entities": {
            "3DFACE_box": {"offset_x": 0, "faces": 6, "bbox": box_bbox, "volume_mm3": box_vol},
            "polyface_box": {"offset_x": 300, "faces": 6,
                             "bbox": {"min": [300, 0, 0], "max": [400, 200, 300]}, "volume_mm3": box_vol},
            "MESH_box": {"offset_x": 600, "faces": 6,
                         "bbox": {"min": [600, 0, 0], "max": [700, 200, 300]}, "volume_mm3": box_vol},
            "polyline3d": {"offset_x": 900, "points": [list(p) for p in pl_pts],
                           "bbox": {"min": [900, 0, 0], "max": [1000, 200, 300]}},
        },
        "file_bbox": {"min": [0, 0, 0], "max": [1000, 200, 300]},
    }
    return path


# --------------------------------------------------------------------------
# 7. layouts.dxf
# --------------------------------------------------------------------------
def build_layouts():
    doc = new_doc("R2018")
    doc.header["$INSUNITS"] = 4
    doc.layers.add("FROZEN_LAYER", color=6)
    doc.layers.add("VISIBLE_LAYER", color=3)
    msp = doc.modelspace()
    msp.add_line((0, 0), (10000, 0), dxfattribs={"layer": "VISIBLE_LAYER"})
    msp.add_circle((5000, 5000), 2000, dxfattribs={"layer": "VISIBLE_LAYER"})
    msp.add_line((0, 8000), (10000, 8000), dxfattribs={"layer": "FROZEN_LAYER"})

    frozen_layer = doc.layers.get("FROZEN_LAYER")
    lay_a = doc.layouts.new("PLOT-1-50")
    vp_a = lay_a.add_viewport(center=(210, 148.5), size=(400, 300),
                              view_center_point=(5000, 5000), view_height=15000)
    lay_b = doc.layouts.new("PLOT-1-100")
    vp_b = lay_b.add_viewport(center=(210, 148.5), size=(400, 300),
                              view_center_point=(5000, 5000), view_height=30000)
    vp_b.frozen_layers = ["FROZEN_LAYER"]
    frozen_done = "Viewport.frozen_layers = [names]"

    path = save(doc, "layouts.dxf")
    EXPECTED["files"]["layouts.dxf"] = {
        "dxfversion": "AC1032", "insunits": 4, "units": "mm",
        "layouts": ["Model", "PLOT-1-50", "PLOT-1-100"],
        "modelspace_entities": {"LINE": 2, "CIRCLE": 1},
        "layers": {"FROZEN_LAYER": 6, "VISIBLE_LAYER": 3},
        "viewports": [
            {"layout": "PLOT-1-50", "paper_size_mm": [400, 300], "view_height_mm": 15000,
             "scale": "1:50", "frozen_layers": []},
            {"layout": "PLOT-1-100", "paper_size_mm": [400, 300], "view_height_mm": 30000,
             "scale": "1:100", "frozen_layers": ["FROZEN_LAYER"], "freeze_method": frozen_done},
        ],
    }
    return path


# --------------------------------------------------------------------------
# 8. r12.dxf
# --------------------------------------------------------------------------
def build_r12():
    doc = new_doc("R12")
    blk = doc.blocks.new("R12_BLOCK")
    blk.add_line((0, 0), (100, 0))
    counts = {}
    msp = Tally(doc.modelspace(), counts)
    msp.add_line((0, 0), (1000, 0))
    msp.add_line((1000, 0), (1000, 500))
    msp.add_polyline2d([(0, 0), (500, 500), (1000, 0)])
    msp.add_text("R12 TEXT", dxfattribs={"height": 100, "insert": (0, 1000)})
    msp.add_blockref("R12_BLOCK", (2000, 0))
    path = save(doc, "r12.dxf")
    EXPECTED["files"]["r12.dxf"] = {
        "dxfversion": "AC1009", "insunits": None, "units": "mm",
        "insunits_note": "R12 has no $INSUNITS export; ezdxf drops it, so units are not stored",
        "entity_counts_modelspace": counts,
        "block": {"name": "R12_BLOCK", "insert": [2000, 0]},
        "text": "R12 TEXT",
    }
    return path


# --------------------------------------------------------------------------
# 9. xref-missing.dxf
# --------------------------------------------------------------------------
def build_xref_missing():
    doc = new_doc("R2018")
    doc.header["$INSUNITS"] = 4
    style = doc.styles.add("ROMANS_MISSING", font="romans.shx")
    xref = doc.blocks.new("SITE_XREF")
    xref.block.set_flag_state(const.BLK_XREF, True)
    xref_flag_ok = bool(xref.block_record.is_xref)
    # the xref path is group 1 of the BLOCK entity; checked against the saved text below
    try:
        xref.block.dxf.xref_path = "missing_site.dwg"
    except Exception as exc:
        NOTES.append(f"xref path attribute not settable on BLOCK entity: {exc}")
    counts = {}
    msp = Tally(doc.modelspace(), counts)
    msp.add_blockref("SITE_XREF", (0, 0))
    msp.add_text("Font missing", dxfattribs={"style": "ROMANS_MISSING", "height": 200, "insert": (0, 500)})
    imgdef = doc.add_image_def(filename="missing_photo.png", size_in_pixel=(1000, 750))
    msp.add_image(imgdef, insert=(0, 1000), size_in_units=(1000, 750))
    path = save(doc, "xref-missing.dxf")
    with open(path, "r", encoding="utf-8") as fh:
        saved_text = fh.read()
    xref_path_ok = "missing_site.dwg" in saved_text
    EXPECTED["files"]["xref-missing.dxf"] = {
        "dxfversion": "AC1032", "insunits": 4, "units": "mm",
        "entity_counts_modelspace": counts,
        "xref_block": {"name": "SITE_XREF", "target_path": "missing_site.dwg",
                       "is_xref_flag_set": xref_flag_ok, "xref_path_in_saved_file": xref_path_ok},
        "image": {"file": "missing_photo.png", "size_in_pixel": [1000, 750], "insert": [0, 1000],
                  "size_in_units": [1000, 750], "file_exists": False},
        "text_style": {"name": "ROMANS_MISSING", "font": "romans.shx", "font_exists": False},
        "deliberate_audit_errors": "none expected from these; missing external references are not audit errors",
    }
    return path


# --------------------------------------------------------------------------
# 10. big.dxf
# --------------------------------------------------------------------------
def build_big():
    rng = random.Random(20260101)
    doc = new_doc("R2018")
    doc.header["$INSUNITS"] = 6  # metres
    doc.layers.add("SITE-ROADS", color=8)
    doc.layers.add("SITE-PLOTS", color=3)
    doc.layers.add("SITE-TEXT", color=7)
    site = doc.blocks.new("BLK_SITE")
    site.add_line((0, 0), (5, 0))
    site.add_circle((0, 0), 1.5)
    BX, BY = 450000.0, 3990000.0
    bmin = [math.inf, math.inf]
    bmax = [-math.inf, -math.inf]
    counts = {}
    msp = Tally(doc.modelspace(), counts)

    def pt(x, y):
        x = min(max(round(x, 3), 0.0), 500.0)
        y = min(max(round(y, 3), 0.0), 500.0)
        X, Y = round(BX + x, 3), round(BY + y, 3)
        bmin[0], bmin[1] = min(bmin[0], X), min(bmin[1], Y)
        bmax[0], bmax[1] = max(bmax[0], X), max(bmax[1], Y)
        return (X, Y)

    def rnd(a, b):
        return rng.uniform(a, b)

    for _ in range(20000):
        x, y = rnd(0, 500), rnd(0, 500)
        msp.add_line(pt(x, y), pt(x + rnd(-10, 10), y + rnd(-10, 10)),
                     dxfattribs={"layer": "SITE-ROADS"})
    for _ in range(15000):
        x, y = rnd(0, 500), rnd(0, 500)
        n = rng.randint(3, 6)
        verts = [pt(x + rnd(-8, 8), y + rnd(-8, 8)) for _ in range(n)]
        msp.add_lwpolyline(verts, close=rng.random() < 0.5, dxfattribs={"layer": "SITE-PLOTS"})
    for _ in range(9800):
        x, y = rnd(0, 500), rnd(0, 500)
        msp.add_circle(pt(x, y), round(rnd(0.5, 20), 3), dxfattribs={"layer": "SITE-PLOTS"})
    for i in range(10000):
        x, y = rnd(0, 500), rnd(0, 500)
        msp.add_text(f"T{i:05d}", dxfattribs={"height": 1.5, "layer": "SITE-TEXT", "insert": pt(x, y)})
    for _ in range(5000):
        x, y = rnd(0, 500), rnd(0, 500)
        s = rng.randint(0, 359)
        msp.add_arc(pt(x, y), round(rnd(1, 30), 3), s, s + rng.randint(10, 180),
                    dxfattribs={"layer": "SITE-ROADS"})
    for _ in range(200):
        x, y = rnd(0, 500), rnd(0, 500)
        msp.add_blockref("BLK_SITE", pt(x, y), dxfattribs={"rotation": rng.randint(0, 359)})

    total = sum(counts.values())
    path = save(doc, "big.dxf")
    EXPECTED["files"]["big.dxf"] = {
        "dxfversion": "AC1032", "insunits": 6, "units": "m",
        "entity_counts_modelspace": counts,
        "entity_total": total,
        "site_m": {"width": 500, "height": 500, "offset": [BX, BY]},
        "bbox_xy": {"min": bmin, "max": bmax},
        "block_inserts": {"name": "BLK_SITE", "count": 200},
        "seed": 20260101,
    }
    return path


# --------------------------------------------------------------------------
# 11. malformed/
# --------------------------------------------------------------------------
def build_malformed(plan_bytes):
    os.makedirs(MAL, exist_ok=True)
    written = {}

    def w(name, data):
        with open(os.path.join(MAL, name), "wb") as fh:
            fh.write(data)
        written[name] = len(data)

    w("empty.dxf", b"")
    w("garbage.dwg", random.Random(20260101).randbytes(4096))
    w("trunc.dxf", plan_bytes[: int(len(plan_bytes) * 0.6)])

    text = plan_bytes.decode("utf-8")
    lines = text.split("\n")
    for i, line in enumerate(lines):
        if line == "LINE" and i > 0 and lines[i - 1].strip() == "0":
            lines[i - 1] = "ZZ"  # non-numeric group code
            break
    w("badgroup.dxf", "\n".join(lines).encode("utf-8"))

    note = b"Meeting notes: check the door swing on level 2.\n"
    with open(os.path.join(MAL, "notes.txt"), "wb") as fh:
        fh.write(note)
    written["notes.txt"] = len(note)
    w("fake.dwg", note)  # notes.txt renamed as .dwg

    w("header-only.dwg", b"AC1032" + b"\x00" * 122)

    nan_dxf = "\n".join([
        "0", "SECTION", "2", "ENTITIES",
        "0", "LINE", "8", "0", "10", "nan", "20", "0", "30", "0", "11", "10", "21", "10", "31", "0",
        "0", "LINE", "8", "0", "10", "0", "20", "0", "30", "0", "11", "1e400", "21", "0", "31", "0",
        "0", "ENDSEC", "0", "EOF", "",
    ])
    w("nan-coords.dxf", nan_dxf.encode("utf-8"))
    return written


# --------------------------------------------------------------------------
# audit and main
# --------------------------------------------------------------------------
def audit(path):
    try:
        doc = ezdxf.readfile(path)
    except Exception as exc:
        return {"readfile_error": type(exc).__name__, "message": str(exc)[:200]}
    aud = doc.audit()
    return {
        "errors": len(aud.errors),
        "fixes": len(aud.fixes),
        "first_messages": [str(e.message)[:160] for e in aud.errors[:5]],
    }


def main():
    os.makedirs(OUT, exist_ok=True)
    for name in os.listdir(OUT):
        if name.endswith(".dxf") or name.endswith(".dwg") or name == "expected.json":
            os.remove(os.path.join(OUT, name))

    plan_path = build_plan_mm()
    build_curves()
    build_dims()
    for name, version in (("arabic.dxf", "R2018"), ("arabic-r2000.dxf", "R2000")):
        _, info = build_arabic(version, name)
        EXPECTED["files"][name] = info
    build_mirrored_ocs()
    build_three_d()
    build_layouts()
    build_r12()
    build_xref_missing()
    build_big()

    with open(plan_path, "rb") as fh:
        plan_bytes = fh.read()
    mal = build_malformed(plan_bytes)
    EXPECTED["files"]["malformed"] = {
        name: {"bytes": size, "expected": {
            "empty.dxf": "zero bytes; readfile must fail",
            "garbage.dwg": "random bytes; not DXF or DWG",
            "trunc.dxf": "plan-mm.dxf cut at 60 percent; truncated ENTITIES",
            "badgroup.dxf": "group code line before LINE replaced by 'ZZ'",
            "notes.txt": "plain text note",
            "fake.dwg": "copy of notes.txt named .dwg",
            "header-only.dwg": "AC1032 magic plus zero bytes",
            "nan-coords.dxf": "LINE with nan start x and 1e400 end x",
        }[name]} for name, size in mal.items()}

    # audits for valid files
    audits = {}
    for name in sorted(EXPECTED["files"]):
        if name == "malformed":
            continue
        path = os.path.join(OUT, name)
        if os.path.exists(path):
            audits[name] = audit(path)
    EXPECTED["audit_doc_audit"] = audits
    audits_mal = {}
    for name in sorted(mal):
        if name.endswith(".dxf") or name.endswith(".dwg"):
            audits_mal[name] = audit(os.path.join(MAL, name))
    EXPECTED["audit_malformed_readfile"] = audits_mal

    hashes = {}
    for root, _, files in os.walk(OUT):
        for f in sorted(files):
            if f == "expected.json":
                continue
            full = os.path.join(root, f)
            rel = os.path.relpath(full, OUT).replace(os.sep, "/")
            hashes[rel] = {"bytes": os.path.getsize(full), "sha256": sha256(full)}
    EXPECTED["file_sizes_and_sha256"] = hashes
    EXPECTED["build_notes"] = NOTES

    with open(os.path.join(OUT, "expected.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(EXPECTED, fh, indent=2, sort_keys=True, ensure_ascii=False)
        fh.write("\n")

    for rel in sorted(hashes):
        print(f"{hashes[rel]['bytes']:>10}  {rel}")


if __name__ == "__main__":
    # ezdxf orders some tables from hash-based containers, so the output bytes depend on
    # Python's hash seed. Re-run once under PYTHONHASHSEED=0 to keep the files repeatable.
    if os.environ.get("PYTHONHASHSEED") != "0":
        import subprocess
        import sys

        child_env = dict(os.environ, PYTHONHASHSEED="0")
        raise SystemExit(subprocess.call([sys.executable, os.path.abspath(__file__)], env=child_env))
    main()
