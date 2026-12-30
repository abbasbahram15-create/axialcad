"""Independent check of exported DXF copies with ezdxf. Usage: check_exports.py FILE [FILE...]"""
import sys, collections, ezdxf
from ezdxf import recover
bad = 0
for f in sys.argv[1:]:
    doc, audit = recover.readfile(f)
    kinds = collections.Counter(e.dxftype() for e in doc.modelspace())
    strict = 'ok'
    try: ezdxf.readfile(f)
    except Exception as e: strict = repr(e); bad += 1
    bad += len(audit.errors)
    print(f.split('\\')[-1], doc.dxfversion, 'units', doc.header.get('$INSUNITS'), dict(kinds), 'errors', len(audit.errors), 'fixes', len(audit.fixes), 'strict', strict)
sys.exit(1 if bad else 0)
