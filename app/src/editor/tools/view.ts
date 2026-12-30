/** View tray: zoom, full screen, layouts, saved views, 3D, display options. */
import type { ViewD } from '../../contracts';
import { t } from '../../lib/i18n';
import { btn, choose, confirmBox, h, icon, promptBox, sheet, toast } from '../../ui/kit';
import type { Editor } from '../editor';

export function setupView(ed: Editor) {
  const T = ed.tools;
  T.fit = () => ed.fit();
  T.zoomwin = async () => { const r = await ed.box(t('Zoom window: drag a box around the area')); if (r.box) ed.zoomBox(r.box, 0.01); };
  T.fullscreen = () => { const on = ed.root.classList.toggle('full'); if (on) { document.documentElement.requestFullscreen?.().catch(() => {}); const x = btn({ icon: 'close', title: t('Leave full screen'), onClick: () => T.fullscreen(ed) }); x.classList.add('ed-exit'); ed.viewEl.append(x); } else { ed.viewEl.querySelector('.ed-exit')?.remove(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } };
  ed.toggled.fullscreen = () => ed.root.classList.contains('full');
  T.viewonly = () => ed.setViewOnly(!ed.viewOnly); ed.toggled.viewonly = () => ed.viewOnly;
  T.layouts = async () => {
    const ls = [...ed.doc.layouts].sort((a, b) => a.order - b.order); if (!ls.some(l => l.model)) ls.unshift({ name: 'Model', model: true, order: 0, paper: [0, 0], ext: null }); const id = await choose({ title: t('Model and layouts'), items: ls.map(l => ({ id: l.name, label: l.model ? t('Model') : l.name, note: l.model ? t('Model space') : l.paper[0] > 0 ? t('Paper {w} × {h}', { w: +l.paper[0].toFixed(0), h: +l.paper[1].toFixed(0) }) : t('Paper space'), on: l.name === ed.scene.space })) }); if (id) ed.setSpace(id);
  };
  const go = (v: ViewD) => { if (!v.paper) ed.setSpace('Model'); ed.zoomBox({ minX: v.c[0] - v.w / 2, maxX: v.c[0] + v.w / 2, minY: v.c[1] - v.h / 2, maxY: v.c[1] + v.h / 2 }, 0); };
  T.views = () => {
    const box = h('div'); const draw = () => box.replaceChildren(ed.doc.views.length ? h('div', { class: 'ed-list' }, ...ed.doc.views.map(v => h('div', { class: 'ed-item' }, h('button', { class: 'ed-item-main', type: 'button', on: { click: () => { s.close(); go(v); } } }, h('bdi', null, v.name), h('small', null, v.paper ? t('Paper space') : t('Model space'))), ed.viewOnly ? null : btn({ icon: 'trash', title: t('Delete {name}', { name: v.name }), kind: 'ghost', onClick: async () => { if (await confirmBox({ title: t('Delete view tag'), body: t('Delete the view tag {name}? You can undo this.', { name: v.name }), ok: t('Delete'), danger: true })) { ed.commit(t('Delete view tag'), [{ k: 'view-', name: v.name }]); draw(); } } })))) : h('p', { class: 'note' }, t('No view tags yet. Zoom to an area and save it here to return with one tap.')));
    const s = sheet({ title: t('View tags'), body: box, actions: ed.viewOnly ? [] : [btn({ icon: 'plus', label: t('Save this view'), kind: 'primary', onClick: async () => { const name = (await promptBox({ title: t('Save this view'), label: t('Name'), value: t('View {n}', { n: ed.doc.views.length + 1 }) }))?.trim(); if (!name) return; if (ed.doc.views.some(v => v.name.toLowerCase() === name.toLowerCase())) { toast(t('That name is already used. Choose another.'), { kind: 'warn' }); return; } const [W, H] = ed.size, v = ed.view; ed.commit(t('Save view tag'), [{ k: 'view+', v: { name, c: [v.x, v.y, 0], w: W / v.s, h: H / v.s, twist: 0, paper: ed.scene.space !== 'Model' } }]); draw(); } })] }); draw();
  };
  T.three = async () => {
    const host = h('div', { class: 'ed-three' }), close = () => { if (!host.isConnected) return; host.dispatchEvent(new CustomEvent('axial:close')); host.remove(); ed.modal = null; }; ed.root.append(host); ed.modal = close;
    const { openDrawing3D } = await import('../../model3d/index'); await openDrawing3D(host, { ents: ed.doc.spaceEnts('Model').filter(e => ed.doc.shown(e)), blocks: [...ed.doc.blocks.values()], layers: [...ed.doc.layers.values()], units: ed.doc.units, name: ed.meta.name }, { back: close, openFile: id => { close(); ed.nav.openFile(id); }, refresh: () => ed.nav.refresh() });
  };
  T.lweight = () => { ed.scene.opts.lweights = !ed.scene.opts.lweights; ed.savePrefs(); ed.scene.request(); toast(ed.scene.opts.lweights ? t('Line weights on') : t('Line weights off'), { ms: 1200 }); }; ed.toggled.lweight = () => ed.scene.opts.lweights;
  T.bg = async () => { const id = await choose({ title: t('Canvas color'), items: [{ id: 'midnight', label: t('Midnight') }, { id: 'black', label: t('Black') }, { id: 'paper', label: t('White paper') }].map(x => ({ ...x, on: x.id === ed.bg })) }); if (id) { ed.setBg(id); ed.savePrefs(); } };
  T.regen = () => { ed.doc.index(); ed.scene.request(); toast(t('Drawing redrawn'), { ms: 1200 }); };
  void icon;
}
