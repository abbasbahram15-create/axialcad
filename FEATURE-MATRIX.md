# AxialCad 1.0.0-rc.2: feature matrix

Status words:

- **Tested**: an automated test uses the feature and checks its result.
- **Partial**: works within the limit stated in the row.
- **Untested**: built, but no test or device has confirmed it.
- **Not built**: absent, with the reason.

Browser tests ran in desktop Chrome with emulated touch and phone/tablet sizes. **Nothing here has run on a real Android phone, iPhone or iPad yet.**

Test files are in `app/tests`. Browser tests (`e2e/…`) drive `app/dist/test-web`: the release build with a stand-in for Google.

## 0. Sign-in

| Feature | Status | Test |
|---|---|---|
| Nothing opens before a Google sign-in | Tested with a stand-in for Google; **not with Google itself**, which needs your client ID | `e2e/signin.mjs`, `auth.test.ts` |
| Forged, foreign, expired and unrequested answers are refused | Tested | `auth.test.ts` |
| Only approved email addresses can sign in; an empty list lets nobody in | Tested | `auth.test.ts`, `e2e/signin.mjs` |
| Offline use after signing in; sign out in Settings | Tested | `e2e/signin.mjs`, `e2e/offline.mjs` |
| Return from the browser to the Android app | Untested on a device | |
| Protection against a modified app | Not possible without a server | |

## 1. Library

| Feature | Status | Test |
|---|---|---|
| Recent, favorites, drawings, thumbnails, list and grid | Tested | `e2e/library.mjs` |
| Search, filter by type, folders, multiselect | Tested | `e2e/library.mjs` |
| Sort | Untested | |
| Duplicate, Trash, restore | Tested | `e2e/library.mjs` |
| File picker | Tested in Chrome | every browser test |
| Added fonts | Partial: storage and backup tested, not the screen | `store.test.ts` |
| Offline storage, cold start without a network | Tested | `e2e/offline.mjs` |
| Autosave, crash recovery, undo after a reload | Tested | `e2e/app.mjs` |
| Version history | Tested | `e2e/file-tools.mjs`, `store.test.ts` |
| Backup file, moved to an empty device | Tested | `e2e/library.mjs` |
| Same drawing in two windows is refused | Tested | `e2e/app.mjs` |
| Android share sheet and "Open with" | Untested on a device; the page side is tested with a simulated bridge | `e2e/app.mjs` |
| Cloud sync | Not built: you chose offline only | |

## 2. Drawings

| Feature | Status | Test |
|---|---|---|
| Open DWG and DXF, edit, export copies | Tested | `cad.test.ts`, `e2e/release.mjs` |
| Original file is never changed | Tested byte for byte | `e2e/release.mjs` |
| Exported DXF read by independent software (ezdxf) | Tested: 0 errors | `check_exports.py`, `cad.test.ts` |
| Lengths, areas, dimension values and labels equal AutoCAD's | Tested against AutoCAD 2027, from DWG and DXF, also in turned and flipped coordinate systems | `autocad.test.ts` |
| Exported DWG and DXF open in AutoCAD | Tested in AutoCAD 2027: 0 audit errors, same values, same labels after AutoCAD redraws them | `acadwrite.test.ts` |
| Save as DWG 2000, 2004, 2010, 2013, 2018 and DXF 2000 to 2018, text or binary | Tested in AutoCAD 2027 | `acadwrite.test.ts` |
| Save as DWG 2007 | Not built: saved as 2018 with a warning | `cad.test.ts` |
| Save as R12, R13 or R14 | **Removed**: AutoCAD refused those DXF files. Such drawings still open, and are saved as 2000 with a warning | `cad.test.ts` |
| Visual styles in DWG before 2007 and in DXF | Left out with a warning; they only control 3D shading | `acadwrite.test.ts` |
| Missing fonts, Xrefs, unsupported objects, version, units | Tested | `e2e/file-tools.mjs`, `cad.test.ts` |
| SHX fonts | Partial: shown with a substitute font | |
| Proxy objects, 3D solids, regions, OLE, tables | Untested with real files | |
| Binary DXF | Saving tested in AutoCAD 2027; opening one made by another program is untested | `acadwrite.test.ts` |
| Damaged files give a clear message | Tested, 5 kinds | `e2e/app.mjs`, `cad.test.ts` |
| Large plan (60,000 objects) | Tested on this PC: opens in 3 s, pans at 5 ms a frame | `e2e/app.mjs` |
| Pinch, pan, fit, zoom window, full screen, view only | Tested | `e2e/app.mjs`, `e2e/view.mjs`, `e2e/tools.mjs` |
| Selection, window selection, grips, undo, redo | Tested | `e2e/tools.mjs` |
| Model and paper layouts, view tags | Tested | `e2e/view.mjs`, `e2e/tools.mjs` |
| Layers: list, new, current, hide, isolate, previous, all on, lock | Tested | `e2e/tools.mjs`, `e2e/view.mjs` |
| Colors by layer, block and index; line weights; canvas color | Tested | `e2e/tools.mjs`, `e2e/view.mjs` |
| 3D: wireframe, hidden line, shaded, realistic | Tested | `e2e/library.mjs` |
| 3D: section and orbit | Partial: section opens in a test; orbit has no test of its own | `e2e/library.mjs` |

## 3. Draw, modify, find

All in `e2e/tools.mjs`, which checks the resulting geometry. The maths is also in `geom.test.ts`, `region.test.ts` and `match.test.ts`.

| Feature | Status |
|---|---|
| Line, polyline, rectangle, circle, arc, ellipse, spline, point, text | Tested |
| Multileader, sketch, smart pen, revision cloud, hatch, divide | Tested |
| Move, copy, incremental copy, rotate, scale, mirror, erase | Tested |
| Trim, extend, fillet, chamfer, explode, properties | Tested |
| Offset | Tested; for ellipses and splines the result is a close approximation |
| Exact entry: coordinates, relative, polar, distance and direction | Tested |
| Endpoint snap, loupe above the finger | Tested |
| Other snaps (midpoint, center, intersection, perpendicular), grid, ortho | Partial: intersection maths tested, not each snap by touch |
| Find text, find similar graphics, insert, make and count blocks | Tested |
| Clipboard | Tested within a drawing; between two drawings untested |
| Stylus | Untested: the code gives a pen priority over the palm |

## 4. Annotate, measure, dimension, output

| Feature | Status | Test |
|---|---|---|
| Freehand, arrow, line, note, cloud, box, oval, callout, numbering | Tested | `e2e/annotate-measure.mjs` |
| Photo, video, voice note | Tested with a simulated camera and microphone | `e2e/annotate-measure.mjs` |
| Site issue pins, annotation list, search, CSV and ZIP export | Tested | `e2e/annotate-measure.mjs` |
| Distance, continuous, batch, area with holes, perimeter, facade | Tested | `e2e/annotate-measure.mjs`, `takeoff.test.ts` |
| Coordinates, arc length, entity, angle, count | Tested | `e2e/annotate-measure.mjs` |
| Calibrate; results say "model units" or calibrated | Tested | `e2e/annotate-measure.mjs` |
| Result history, hide, CSV; takeoff CSV for the BOQ | Tested | `e2e/annotate-measure.mjs`, `takeoff.test.ts` |
| Dimensions: aligned, linear, angular, radius, diameter, arc length, three-point arc | Tested | `e2e/tools.mjs` |
| Compare revision | Tested | `e2e/file-tools.mjs` |
| PDF and PNG | Tested; 1:50 checked, 4 m prints as 80 mm | `e2e/release.mjs`, `pdf.test.ts` |
| Arabic and Kurdish text in PDF | Partial: placed as a picture, so it cannot be selected or searched | `pdf.test.ts` |

## 5. Conversion

Mesh results are always labelled as a mesh, never as a solid.

| Format | Import | Export | Limit |
|---|---|---|---|
| STEP, IGES | Yes, as a mesh | No | Tested with sample cubes; STEP also with an assembly |
| BREP | Yes, as a mesh | No | The file has no unit |
| STL | Yes | Yes | You choose the unit |
| OBJ | Yes | Yes | No textures or free-form curves |
| glTF, GLB | Yes | Yes | No textures or animation; Draco and meshopt files are refused |
| FBX | Yes | No | Static shapes only; binary FBX is untested |
| DXF (3D) | Yes | Yes, as a mesh | ACIS solids are not converted |
| SAT | No | Partial | Only copies out SAT data already stored in a DWG |
| SAB, X_T, JT | **Blocked** | **Blocked** | Needs a paid SDK (Siemens, Spatial or ODA). The app says so and produces nothing |

Tests: `convert.test.ts`, `e2e/library.mjs`. Models above 600,000 triangles and third-party glTF or OBJ files are untested.

## 6. Interface

| Feature | Status | Test |
|---|---|---|
| Phone, small phone, landscape, tablet, iPad sizes in 3 languages | Tested | `e2e/app.mjs` |
| Light and dark library, midnight canvas | Tested | `e2e/app.mjs` |
| Arabic and Sorani, right to left, 1,371 texts | Complete, but machine-made: needs a native reader | `i18n.mjs` |
| Screen readers | Untested | |
