/** Every editor tool, grouped into trays. `icon` names live in src/ui/icons.ts. Labels are i18n keys. */
export interface ToolDef { id: string; label: string; icon: string; /** modifies the drawing; hidden in view-only mode */ edit?: boolean }
export interface TrayDef { id: string; label: string; icon: string; tools: ToolDef[] }

const T = (id: string, label: string, edit = false, icon = id): ToolDef => ({ id, label, icon, edit });

export const TRAYS: TrayDef[] = [
  { id: 'view', label: 'View', icon: 'view', tools: [
    T('fit', 'Fit'), T('zoomwin', 'Zoom window'), T('fullscreen', 'Full screen'), T('viewonly', 'View only'),
    T('layouts', 'Layouts'), T('views', 'View tags'), T('three', '3D view'), T('overlay', 'Compare revision'),
    T('lweight', 'Line weights'), T('bg', 'Canvas color'), T('regen', 'Redraw'),
  ] },
  { id: 'draw', label: 'Draw', icon: 'draw', tools: [
    T('line', 'Line', true), T('pline', 'Polyline', true), T('rect', 'Rectangle', true), T('circle', 'Circle', true),
    T('arc', 'Arc', true), T('ellipse', 'Ellipse', true), T('spline', 'Spline', true), T('point', 'Point', true), T('text', 'Text', true),
    T('mleader', 'Multileader', true), T('sketch', 'Sketch', true), T('smartpen', 'Smart pen', true),
    T('cloud', 'Revision cloud', true), T('hatch', 'Hatch', true), T('divide', 'Divide', true),
  ] },
  { id: 'modify', label: 'Modify', icon: 'modify', tools: [
    T('move', 'Move', true), T('copy', 'Copy', true), T('copyinc', 'Incremental copy', true), T('rotate', 'Rotate', true),
    T('scale', 'Scale', true), T('mirror', 'Mirror', true), T('erase', 'Erase', true), T('trim', 'Trim', true),
    T('extend', 'Extend', true), T('offset', 'Offset', true), T('fillet', 'Fillet', true), T('chamfer', 'Chamfer', true),
    T('explode', 'Explode', true), T('props', 'Properties', true), T('clipcopy', 'Copy to clipboard'), T('paste', 'Paste', true),
  ] },
  { id: 'annotate', label: 'Annotate', icon: 'annotate', tools: [
    T('mk-sketch', 'Freehand'), T('mk-arrow', 'Arrow'), T('mk-line', 'Straight line'), T('mk-text', 'Note'), T('mk-cloud', 'Cloud'),
    T('mk-rect', 'Box'), T('mk-ellipse', 'Oval'), T('mk-leader', 'Callout'), T('mk-number', 'Numbering'),
    T('mk-photo', 'Photo'), T('mk-audio', 'Voice note'), T('mk-video', 'Video'), T('mk-issue', 'Issue pin'), T('mk-list', 'Annotation list'),
  ] },
  { id: 'measure', label: 'Measure', icon: 'measure', tools: [
    T('ms-dist', 'Distance'), T('ms-chain', 'Continuous'), T('ms-batch', 'Batch lengths'), T('ms-area', 'Area'),
    T('ms-facade', 'Facade'), T('ms-coord', 'Coordinates'), T('ms-arc', 'Arc length'), T('ms-entity', 'Entity'),
    T('ms-angle', 'Angle'), T('ms-count', 'Count items'), T('ms-cal', 'Calibrate'), T('ms-list', 'Results'), T('ms-boq', 'Takeoff CSV'),
  ] },
  { id: 'dim', label: 'Dimension', icon: 'dim', tools: [
    T('dim-aligned', 'Aligned', true), T('dim-linear', 'Linear', true), T('dim-angular', 'Angular', true), T('dim-radius', 'Radius', true),
    T('dim-diameter', 'Diameter', true), T('dim-arclen', 'Arc length dimension', true), T('dim-arc3', 'Three-point arc', true),
  ] },
  { id: 'layer', label: 'Layers', icon: 'layer', tools: [
    T('ly-list', 'All layers'), T('ly-new', 'New layer', true), T('ly-current', 'Set current', true), T('ly-hide', 'Hide layer'),
    T('ly-isolate', 'Isolate layer'), T('ly-prev', 'Previous layers'), T('ly-allon', 'All layers on'), T('ly-lock', 'Lock layer', true),
  ] },
  { id: 'find', label: 'Find', icon: 'find', tools: [
    T('find-text', 'Find text'), T('find-like', 'Find similar graphics'), T('blk-insert', 'Insert block', true), T('blk-count', 'Count blocks'),
  ] },
  { id: 'file', label: 'File', icon: 'file', tools: [
    T('save', 'Save version'), T('history', 'Version history'), T('export', 'Export copy'), T('pdf', 'PDF'), T('png', 'PNG'),
    T('share', 'Share'), T('info', 'File info'), T('settings', 'Drawing settings'), T('help', 'Help'),
  ] },
];
export const TOOL_IDS = TRAYS.flatMap(t => t.tools.map(x => x.id));
/** Extra glyphs used by the shell and the library. */
export const UI_ICONS = ['back', 'close', 'menu', 'more', 'search', 'sort', 'filter', 'grid', 'list', 'star', 'star-on', 'folder', 'folder-add', 'fonts',
  'plus', 'minus', 'check', 'undo', 'redo', 'trash', 'restore', 'edit', 'duplicate', 'open', 'recent', 'drawings', 'convert', 'gear', 'sun', 'moon', 'lang',
  'eye', 'eye-off', 'lock', 'unlock', 'warn', 'info-c', 'chev-end', 'chev-down', 'chev-up', 'snap', 'ortho', 'gridsnap', 'keyboard', 'target', 'mic', 'stop', 'play',
  'camera', 'download', 'upload', 'cloud-off', 'backup', 'select', 'flip', 'cube', 'wire', 'shaded', 'realistic', 'hidden-line', 'section', 'orbit', 'pan',
  'sn-end', 'sn-mid', 'sn-cen', 'sn-int', 'sn-per', 'sn-near', 'sn-quad', 'sn-node', 'lasso', 'window', 'drag', 'layers-pick', 'file-dwg', 'file-dxf', 'file-3d'];
