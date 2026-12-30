# AxialCad architecture

Offline-first mobile CAD. TypeScript, no UI framework, esbuild. One web build is used by the PWA and the Android WebView wrapper.
The only network use is the Google sign-in: the Google page itself, and Google's public signing keys. Drawings are never sent. No analytics, no remote fonts, no CDN. App ID `com.axialume.axialcad`.

## Rules
- `src/contracts.ts` is the contract. Don't change it without telling the lead.
- Never pretend. If something is unsupported or partial, report it to the user. Never silently drop data.
- Original file bytes are immutable. Exports are always copies.
- `core/` is pure (no DOM), so it runs in Node tests.
- User-visible strings go through `t('English text')` from `src/lib/i18n.ts`. The English text is the key.
- CSS uses logical properties (`inset-inline-start`, `margin-inline`), so RTL works. The canvas itself never mirrors.
- Imports have no file extension. `three` and `rbush` have no types; `src/shims.d.ts` declares them.

## Data flow
original bytes -> CAD worker (acad-ts CadDocument, the source of truth for export) -> DocData (plain JSON) -> main-thread `Doc`
edit -> Tx{ops,inv} -> applied to `Doc`, posted to worker `apply`, appended to the IndexedDB journal
reopen / crash recovery = open original bytes + replay journal[0..head]. Undo = apply inv, head--.

## Sign-in
`signin.json` holds the Google client ID, the web address and the list of approved people. `build.mjs` refuses a release build without them.
`src/main.ts` keeps the app closed until `src/lib/auth.ts` has verified a Google ID token (RS256, issuer, audience, nonce, list of people) against Google's keys. The signed token stays on the device and is verified again at every start, so the app works offline afterwards.
Web: `public/signin.html` receives Google's answer. Android: the same page hands it to the app through an `intent://` link; only gated builds get the INTERNET permission.
There is no server, so a person who modifies the app itself can remove the check.

## Accuracy
AutoCAD is the reference. `tests/acad/make.ps1` lets the installed AutoCAD make drawings (DWG and DXF) and write down what it measures and shows; `tests/autocad.test.ts` compares reading with that, and `tests/acadwrite.test.ts` opens every saved format in AutoCAD, audits it, measures it and lets AutoCAD draw the dimensions again.
Faults of the library are corrected at run time in `src/cad/dxffix.ts`, `src/cad/speedup.ts` and `CadEngine.write`; the library on disk is not changed.

## Layout
- `src/core/`    geom, tessellate, snap, edit ops, dims, measure (lead)
- `src/editor/`  Doc, renderer, input, tool runtime, tools (lead)
- `src/cad/`     worker + client over acad-ts
- `src/model3d/` three.js viewer, converters, conversion center
- `src/lib/`     store (IndexedDB), i18n, platform
- `src/ui/`      design system, library screens, settings
- `android/`     WebView wrapper
- `tests/`       node tests `*.test.mjs`, bundled via `tests/run.mjs`; `tests/fixtures`, `tests/e2e`
- `build.mjs`    web build -> `dist/web`; `android/build.mjs` -> APK

## Design tokens (`src/ui/base.css`)
Midnight canvas `#0a0d18`; ink surfaces `#121629`, `#1a1f36`; hairline `#2a3050`; text `#e9ecf8`; muted `#98a0c0`.
Violet `#8b6cff` = primary/active. Cyan `#35d6ee` = precision (crosshair, snaps, measurements). Warm amber only for warnings.
Light library: paper `#f6f6fb`, card `#ffffff`, text `#171a2b`, violet `#6142e0`, cyan `#007f96`.
System font stack; tabular numerals for all values. Touch targets >= 44px (tool buttons 52px). Radius 6/10. No gradients, glass or glow.

## Tooling
Node: `C:\Users\pc\AppData\Local\Programs\Python\Python310\Lib\site-packages\playwright\driver\node.exe` (not on PATH).
Packages live in `../tooling/node_modules`; esbuild uses `nodePaths`, tsc uses `paths`.
Independent DXF check: `../tooling/.qa/Scripts/python.exe` with ezdxf.
