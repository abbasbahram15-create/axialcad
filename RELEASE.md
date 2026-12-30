# AxialCad 1.0.0-rc.2: release handoff

Built 29 December 2026. **Not ready to give out yet**: the Google sign-in needs your web address, Google client ID and list of approved emails first ([SIGN-IN-SETUP.md](SIGN-IN-SETUP.md)).

Product name: **AxialCad**. App ID: **`com.axialume.axialcad`**. The ID cannot change after people install the app.

## The files

| File | Use | SHA-256 |
|---|---|---|
| `app\dist\AxialCad-1.0.0-rc.2-no-login.apk`, 8.8 MB, signed | **Only for your own check of drawings and dimensions. It has no login. Do not give it out.** | `7f841bde516f9c43403b3ee650d3ebbdaa2b48abd9bb22680e442d8e0bcae9b6` |
| `app\dist\AxialCad-1.0.0-rc.1.apk` and `app\dist\web\` | **Old. Do not ship.** No login, and it has the faults listed below | see `SHA256SUMS.txt` |
| APK and `web` folder with the login | Made as soon as `app\signin.json` is filled in | |

The build refuses to make a release without the sign-in settings, so a version without a login cannot be made by accident. The no-login APK has "no-login" in its name and in its version.

Signing certificate SHA-256: `4dd487794705b601b3a5e3ff9c3b896fa57b3732ad5e67f5c77980c39d924602`

## What is new

**Google sign-in.** Nothing opens before a person has signed in with Google. After that the app works offline until they sign out in Settings. **Only the email addresses you approve can sign in.** Without a list the build stops, and the app would let nobody in. Adding or removing a person needs a new version.

- The version with a login has the Android **INTERNET permission**, which rc.1 did not have. It is used only for the sign-in. Drawings are never uploaded.
- The check runs inside the app because there is no server. It stops normal use without an account, but not a skilled person who modifies the app.

**Accuracy, checked against AutoCAD 2027 on this PC.** AutoCAD made the test drawings and wrote down its own lengths, areas, dimension values and labels. AxialCad had to show the same. Every format AxialCad saves was then opened in AutoCAD, audited, measured, and its dimensions drawn again by AutoCAD.

Faults found in rc.1 and fixed:

| Fault in rc.1 | Effect |
|---|---|
| Dimensions in turned or flipped coordinate systems | Could show a wrong number, for example 61.60 instead of 111.60 |
| Ordinate dimensions | Could have the wrong sign or measure the wrong direction |
| Horizontal dimensions in a DXF made by AutoCAD | Could be read as aligned, for example 111.80 instead of 100.00 |
| Dimension styles in a DXF made by AutoCAD | Settings that the file leaves out got wrong values, such as the number of decimals |
| Saving as DXF | AutoCAD refused files with linear dimensions or wipeouts |
| Saving an AutoCAD drawing as DWG 2000 or 2004 | AutoCAD could not open the file |
| Binary DXF 2000 and 2004 | Arabic, Kurdish and symbols such as ⌀ became `?` |
| DXF text with `^` | `5^2` was shown as `5^ 2` |

**Removed: saving as R12, R13 and R14.** AutoCAD refused those DXF files. Such drawings still open, and are saved as AutoCAD 2000 with a warning.

## Signing key: back this up

The key is in `C:\Users\pc\AxialCad-signing\`, outside this project. Only your Windows account can read the folder. The password is in `password.txt` there and was never printed.

**Copy that whole folder to a private place now.** Without it you cannot update the app; people would have to uninstall it and lose their work. Never share it or put it in a repository.

## Your check on a phone

Android 8.0 or later. Copy the no-login APK to the phone, tap it, and allow installs from that source when Android asks. It updates rc.1 in place, and drawings stay.

1. Open one of your own DWG files and compare several dimensions with AutoCAD.
2. Measure a known length.
3. Draw a line with a finger; check the loupe and snapping.
4. Close the app fully, reopen it, and check that the edit is there.
5. Export a DWG, share it, and open it in AutoCAD.
6. Take a photo note and a voice note. Then deny the microphone and try again.
7. Switch to Arabic and to Kurdish.

After the login is set up, also check: sign in with Google, return to the app, airplane mode, sign out.

## Hosting the web app (iPhone, iPad, desktop)

Nothing has been published; that step is with Codex. Host only a `web` folder built **with** the login.

- It needs a permanent HTTPS address. Android sign-in uses the same address.
- Upload the contents unchanged and keep the folder structure.
- Serve `.wasm` as `application/wasm` and `.webmanifest` as `application/manifest+json`.
- Do not cache `sw.js` and `index.html` for long, or updates arrive late.
- iPhone and iPad users open it in Safari, then Share, then **Add to Home Screen**. This also protects their drawings better against being cleared by the system.

## Test results

| Check | Result |
|---|---|
| Types | Clean |
| Unit tests, including 37 that use AutoCAD or its files | 219 of 219 |
| 9 files made by AutoCAD (5 DWG, 4 DXF), each saved in 13 formats and opened in AutoCAD | 0 audit errors, same values and labels |
| Sign-in, with a stand-in for Google | 12 of 12 |
| Every drawing, editing, dimension, layer and find tool | 50 of 50 |
| Whole app: 5 sizes, 3 languages, damaged files, crash recovery | 32 of 32 |
| Library, backup, conversion, 3D | 13 of 13 |
| Display tools | 8 of 8 |
| Annotate and measure; file tools; offline use | All passed |
| Exported DXF in ezdxf, an independent reader | 0 errors |
| No-login web app and APK each built twice | Identical both times |
| APK with the login | Compiles; not signed or installed, because the settings are missing |

Feature by feature: [FEATURE-MATRIX.md](FEATURE-MATRIX.md).

## Remaining gaps

**Not confirmed**

- Google's real sign-in, and the return from the browser to the Android app.
- Any run on a real Android phone, iPhone or iPad.
- Stylus, native share sheets, a denied microphone, binary DXF made by other programs, binary FBX, and real files with proxies or 3D solids.
- AutoCAD's length of a spline is only an estimate, so splines are compared by their control points and to 0.005% in length.

**Limits by design or license**

- No cloud: work exists only on the device, so users should export backups. Uninstalling deletes everything.
- After a sign-out the drawings stay on the device, and the next approved person who signs in there can open them.
- JT, SAB and X_T need a paid SDK, so they are blocked. No cost was taken on.
- STEP, IGES and BREP open as meshes, not solids, and cannot be written.
- Saving as DXF turns multileaders into a leader plus text, and arc-length dimensions into blocks. DXF, and DWG before 2007, do not keep visual styles (3D shading). The app warns in each case.
- SHX fonts are shown with a substitute.
- There is no native iOS app; that needs an Apple developer account.

**Needs a person**

- Arabic and Sorani texts are machine-made. A native reader who knows CAD terms should check them.
- OpenCascade is under LGPL-2.1. Its files are separate and replaceable in `occt/`, with the license included. Confirm the source-offer duties before public distribution.

## Build it again

First fill in `app\signin.json` and raise both the version and the code in `app\version.json`; Android refuses an update with the same or a lower code. The no-login APK used code 2, so the next one needs 3.

Run these from `C:\Users\pc\AxialumeCAD\app`:

```powershell
$node = 'C:\Users\pc\AppData\Local\Programs\Python\Python310\Lib\site-packages\playwright\driver\node.exe'
& $node build.mjs
& $node android\build.mjs --keystore "$env:USERPROFILE\AxialCad-signing\axialcad-release.p12" --alias axialcad --passfile "$env:USERPROFILE\AxialCad-signing\password.txt"
```

Test:

```powershell
& $node build.mjs --signin tests\signin.json --out dist\test-web
& $node ..\tooling\node_modules\typescript\bin\tsc -p .
& $node tests\run.mjs
& $node tests\i18n.mjs
foreach ($t in 'signin','tools','app','library','view','annotate-measure','file-tools','offline','release') { & $node "tests\e2e\$t.mjs" }
```

`dist\test-web` works only on this PC and must not be hosted. The AutoCAD tests are skipped on a PC without AutoCAD. `tests\acad\make.ps1` makes the AutoCAD drawings again.

The Android tools are read from `C:\Users\pc\Documents\Codex\2026-12-14\you-are-a-app-developer-and\work\build-brand\android` and were not changed. How the code is organized: [app/ARCHITECTURE.md](app/ARCHITECTURE.md).

## Models used

- **Opus**: architecture, editor, geometry, sign-in, AutoCAD comparison, integration and release.
- **Fable**, 1 task: independent, read-only review of the sign-in and the accuracy changes. It found no way around the sign-in screen, and found the ordinate and flipped-coordinate faults. The DXF and old-format fixes were made after that review and were checked with AutoCAD, not reviewed again.
- **Sonnet**, 9 tasks: file reader/writer, library and storage, 3D and conversion, Android wrapper, icons, annotate and measure, file and print tools, Arabic, Sorani.
- **Haiku**, 1 task: test drawings.
- A page-reading helper looked up Google's sign-in documentation.

No paid service was used and nothing was published or uploaded.
