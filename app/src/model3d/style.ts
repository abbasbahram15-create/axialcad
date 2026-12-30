/** Scoped styles of the 3D viewer and the conversion center. The viewer is always midnight. */
const CSS = `
.m3d{position:relative;display:flex;flex-direction:column;inline-size:100%;block-size:100%;min-block-size:0;background:#0a0d18;color:#e9ecf8;overflow:hidden;
  --ink:#121629;--ink2:#1a1f36;--line:#2a3050;--fg:#e9ecf8;--fg2:#98a0c0;--vio:#8b6cff;--cyan:#35d6ee}
.m3d *{box-sizing:border-box}
.m3d button{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
.m3d-top,.m3d-tools{display:flex;align-items:center;gap:4px;background:var(--ink);flex:none}
.m3d-top{padding:4px 6px;padding-block-start:max(4px,var(--safe-t,0px));border-block-end:1px solid var(--line)}
.m3d-title{flex:1;min-inline-size:0;font-size:15px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:0;padding-inline:4px}
.m3d-tools{padding:4px 6px;padding-block-end:max(4px,var(--safe-b,0px));border-block-start:1px solid var(--line);overflow-x:auto;scrollbar-width:none;justify-content:safe center}
.m3d .m3d-b{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;flex:none;min-inline-size:48px;min-block-size:48px;padding:2px 4px;border:1px solid transparent;border-radius:10px;background:none;font-size:11px;line-height:1.2}
.m3d .m3d-b[aria-pressed="true"]{color:var(--vio);border-color:var(--vio);background:var(--ink2)}
.m3d-main{flex:1;display:flex;flex-direction:column;min-block-size:0;min-inline-size:0}
.m3d-stage{position:relative;flex:1;min-block-size:0;touch-action:none;direction:ltr;user-select:none;-webkit-user-select:none}
.m3d-stage canvas{position:absolute;inset:0;inline-size:100%;block-size:100%;display:block}
.m3d-stage svg.m3d-over{position:absolute;inset:0;inline-size:100%;block-size:100%;pointer-events:none;overflow:hidden}
.m3d-read{position:absolute;inset-block-start:8px;left:8px;right:8px;display:flex;justify-content:center;pointer-events:none}
.m3d-read>div{background:var(--ink);border:1px solid var(--line);border-radius:10px;padding:6px 10px;font-size:13px;font-variant-numeric:tabular-nums;text-align:center;max-inline-size:100%}
.m3d-read b{color:var(--cyan);font-size:16px}
.m3d-read small{display:block;color:var(--fg2)}
.m3d-section{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 8px;background:var(--ink2);border-block-start:1px solid var(--line)}
.m3d-section[hidden]{display:none}
.m3d-section input[type=range]{flex:1 1 140px;min-block-size:44px;accent-color:#8b6cff;direction:ltr;margin:0}
.m3d-section .m3d-b{flex-direction:row;min-block-size:44px;min-inline-size:44px;font-size:14px;border-color:var(--line)}
.m3d-section output{font-size:12px;font-variant-numeric:tabular-nums;color:var(--cyan);min-inline-size:64px;text-align:center}
.m3d-msg{margin:auto;padding:24px;text-align:center;max-inline-size:420px}
@media (orientation:landscape) and (max-height:520px){
  .m3d-body{flex-direction:row!important}
  .m3d-tools{flex-direction:column;overflow-x:hidden;overflow-y:auto;border-block-start:0;border-inline-start:1px solid var(--line);justify-content:flex-start;padding-block-end:4px;gap:2px}
  .m3d .m3d-tools .m3d-b{min-inline-size:48px;min-block-size:44px}
  .m3d .m3d-tools .m3d-b span{display:none}
}
.m3d-body{flex:1;display:flex;flex-direction:column;min-block-size:0}

.convert-host{padding:0}
.m3c{display:flex;flex-direction:column;block-size:100%;min-block-size:0;overflow:hidden}
.m3c-head{display:flex;align-items:center;gap:8px;padding:6px 8px;padding-block-start:max(6px,var(--safe-t,0px));border-block-end:1px solid var(--line,#2a3050);flex:none}
.m3c-head h1{font-size:17px;margin:0;flex:1}
.m3c-scroll{flex:1;overflow:auto;padding:12px;padding-block-end:max(12px,var(--safe-b,0px))}
.m3c-col{max-inline-size:720px;margin-inline:auto;display:flex;flex-direction:column;gap:12px}
.m3c button{min-block-size:44px;min-inline-size:44px}
.m3x{min-inline-size:0;display:flex;flex-direction:column;gap:10px}
.m3x h3{font-size:14px;margin:4px 0 0}
.m3x-row{display:flex;flex-wrap:wrap;gap:8px}
.m3x-row>*{min-block-size:44px}
.m3x dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0;font-size:14px;font-variant-numeric:tabular-nums}
.m3x dt{opacity:.7}.m3x dd{margin:0;overflow-wrap:anywhere}
.m3x ul{margin:0;padding-inline-start:18px;font-size:13px;list-style:disc}
.m3x-warn{border-inline-start:3px solid var(--warn,#e0a93a);padding-inline-start:8px}
.m3x select{min-block-size:44px;background:var(--surface-2,#1a1f36);color:inherit;border:1px solid var(--line,#2a3050);border-radius:6px;padding-inline:8px;font:inherit}
.m3x table{border-collapse:collapse;inline-size:100%;font-size:12px}
.m3x th,.m3x td{border-block-end:1px solid var(--line,#2a3050);padding:6px 4px;text-align:start;vertical-align:top}
.m3x-tree{display:flex;flex-direction:column}
.m3x-node{display:flex;align-items:center;gap:6px;min-block-size:44px;border-block-end:1px solid var(--line,#2a3050)}
.m3x-node label{display:flex;align-items:center;gap:10px;flex:1;min-inline-size:0;min-block-size:44px;overflow-wrap:anywhere;font-size:14px}
.m3x-node input{inline-size:22px;block-size:22px;flex:none;accent-color:#8b6cff}
.m3x-node button{min-block-size:44px}
`;

export function injectStyle(): void {
  if (document.getElementById('m3d-style')) return;
  const s = document.createElement('style');
  s.id = 'm3d-style';
  s.textContent = CSS;
  document.head.append(s);
}
