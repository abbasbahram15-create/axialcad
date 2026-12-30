"""Independent check of a DXF written by AxialCad. Usage: python -I cad_ezdxf.py file.dxf
Prints one JSON object with audit errors, entity counts and a few coordinates."""
import collections
import json
import sys

import ezdxf


def main(path):
    doc = ezdxf.readfile(path)
    auditor = doc.audit()
    msp = doc.modelspace()
    counts = collections.Counter(e.dxftype() for e in msp)
    out = {
        "version": doc.dxfversion,
        "errors": [str(e.message) for e in auditor.errors],
        "fixes": [str(e.message) for e in auditor.fixes],
        "counts": counts,
        "lines": [[list(e.dxf.start), list(e.dxf.end)] for e in msp.query("LINE")][:10],
        "circles": [[list(e.dxf.center), e.dxf.radius] for e in msp.query("CIRCLE")][:5],
        "arcs": [[list(e.ocs().to_wcs(e.dxf.center)), e.dxf.radius, e.dxf.start_angle, e.dxf.end_angle,
                  list(e.dxf.extrusion), list(e.start_point), list(e.end_point)] for e in msp.query("ARC")][:5],
        "texts": [e.dxf.text for e in msp.query("TEXT")][:10],
        "dimblocks": [[e.dxf.geometry, len(doc.blocks.get(e.dxf.geometry)) if e.dxf.hasattr("geometry") else 0]
                      for e in msp.query("DIMENSION ARC_DIMENSION")],
    }
    print(json.dumps(out))


main(sys.argv[1])
