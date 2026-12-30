/**
 * Corrects how the library reads and writes dimensions, dimension styles and table styles in DXF.
 * Everything here was checked against files made by AutoCAD itself (tests/acad/fixtures/*.dxf).
 * The library is not modified on disk; its methods are wrapped at run time (see also speedup.ts).
 */
import * as A from '@node-projects/acad-ts';
import { DxfBinaryReader } from '../../../tooling/node_modules/@node-projects/acad-ts/dist/IO/DXF/DxfStreamReader/DxfBinaryReader.js';
import { DxfSectionReaderBase } from '../../../tooling/node_modules/@node-projects/acad-ts/dist/IO/DXF/DxfStreamReader/DxfSectionReaderBase.js';
import { DxfTablesSectionReader } from '../../../tooling/node_modules/@node-projects/acad-ts/dist/IO/DXF/DxfStreamReader/DxfTablesSectionReader.js';
import { DxfObjectsSectionReader } from '../../../tooling/node_modules/@node-projects/acad-ts/dist/IO/DXF/DxfStreamReader/DxfObjectsSectionReader.js';
import { DxfSectionWriterBase } from '../../../tooling/node_modules/@node-projects/acad-ts/dist/IO/DXF/DxfStreamWriter/DxfSectionWriterBase.js';
import { DxfObjectsSectionWriter } from '../../../tooling/node_modules/@node-projects/acad-ts/dist/IO/DXF/DxfStreamWriter/DxfObjectsSectionWriter.js';

const DEG = 180 / Math.PI;
/** Wraps a library method; fails loudly when an update of the library has renamed it. */
function wrap(cls: any, name: string, make: (original: any) => any): void {
  const proto = cls.prototype, original = proto[name];
  if (typeof original !== 'function') throw new Error(`acad-ts: ${name} not found`);
  proto[name] = make(original);
}

// ------------------------------------------------------------------ dimensions

/** Angles stored in degrees that the library takes for plain numbers. */
const ANGLES: Record<number, string> = { 51: 'horizontalDirection', 52: 'extLineRotation', 53: 'textRotation' };

wrap(DxfSectionReaderBase, '_readDimension', original => function (this: any, template: any, map: any, subclass: any) {
  const { code } = this._reader;
  const key = ANGLES[code];
  if (key && key in template.cadObject) {
    template.cadObject[key] = this._reader.valueAsAngle;
    return true;
  }
  // AutoCAD leaves out an angle of zero; the library then makes a horizontal dimension an aligned one, which measures something else.
  if (code === 100 && this._reader.valueAsString === 'AcDbRotatedDimension' && !(template.cadObject instanceof A.DimensionLinear)) {
    template.setDimensionObject(new A.DimensionLinear());
  }
  return original.call(this, template, map, subclass);
});

// The slant of the extension lines was never written. (Codes 51 and 53 are converted in engine.ts, where they are written.)
wrap(DxfSectionWriterBase, '_writeDimensionAligned', original => function (this: any, dim: any, map: any) {
  original.call(this, dim, map);
  if (dim.extLineRotation) this._writer.write(52, dim.extLineRotation * DEG);
});

// ------------------------------------------------------------------ other left-out and ignored values

/** Values AutoCAD leaves out of a DXF file because they are the usual ones, where the library starts from zero. */
export function completeDxf(doc: any): void {
  for (const br of doc.blockRecords) for (const o of br.entities) {
    if (o instanceof A.MText && !o.alignmentPoint.x && !o.alignmentPoint.y) o.alignmentPoint = new A.XYZ(1, 0, 0);
    else if (o instanceof A.Dimension && !o.lineSpacingFactor) o.lineSpacingFactor = 1;
  }
  for (const lt of doc.lineTypes) if (Number(lt.alignment) === 65) lt.alignment = 'A';
}

// Text files spell ^ as "^ ". The library undid that for some values only, so "5^2" was shown as "5^ 2".
// Binary files hold the character as it is.
Object.defineProperty((DxfBinaryReader as any).prototype, 'valueAsString', { configurable: true, get(this: any) { return String(this.value); } });
wrap(DxfSectionReaderBase, 'tryAssignCurrentValue', original => function (this: any, object: any, map: any) {
  const reader = this._reader, raw = reader.value;
  if (typeof raw !== 'string' || !raw.includes('^') || !map || 'subClasses' in map) return original.call(this, object, map);
  reader.value = reader.valueAsString;
  try { return original.call(this, object, map); } finally { reader.value = raw; }
});

// How a hatch treats islands was read but not kept.
wrap(DxfSectionReaderBase, 'readHatch', original => function (this: any, template: any, map: any, subclass: any) {
  if (this._reader.code === 75) template.cadObject.style = this._reader.valueAsShort;
  return original.call(this, template, map, subclass);
});

// ------------------------------------------------------------------ dimension styles

/** What AutoCAD uses for settings that a DXF file leaves out (read from AutoCAD 2027; equal for metric and inch drawings). */
const STYLE: Record<string, unknown> = {
  scaleFactor: 1, arrowSize: 0.18, extensionLineOffset: 0.0625, dimensionLineIncrement: 0.38, extensionLineExtension: 0.18, rounding: 0,
  dimensionLineExtension: 0, plusTolerance: 0, minusTolerance: 0, textHeight: 0.18, centerMarkSize: 0.09, tickSize: 0, alternateUnitScaleFactor: 25.4,
  linearScaleFactor: 1, textVerticalPosition: 0, toleranceScaleFactor: 1, dimensionLineGap: 0.09, alternateUnitRounding: 0, generateTolerances: false,
  limitsGeneration: false, textInsideHorizontal: true, textOutsideHorizontal: true, suppressFirstExtensionLine: false, suppressSecondExtensionLine: false,
  textVerticalAlignment: 0, zeroHandling: 0, angularZeroHandling: 0, arcLengthSymbolPosition: 0, alternateUnitDimensioning: false, alternateUnitDecimalPlaces: 2,
  textOutsideExtensions: false, separateArrowBlocks: false, textInsideExtensions: false, suppressOutsideExtensions: false, angularDecimalPlaces: 0,
  linearUnitFormat: 2, decimalPlaces: 4, toleranceDecimalPlaces: 4, alternateUnitFormat: 2, alternateUnitToleranceDecimalPlaces: 2, angularUnit: 0,
  fractionFormat: 0, decimalSeparator: '.', textMovement: 0, textHorizontalAlignment: 0, suppressFirstDimensionLine: false, suppressSecondDimensionLine: false,
  toleranceAlignment: 1, toleranceZeroHandling: 0, alternateUnitZeroHandling: 0, alternateUnitToleranceZeroHandling: 0, cursorUpdate: false,
  dimensionTextArrowFit: 3, dimensionLineWeight: -2, extensionLineWeight: -2, fixedExtensionLineLength: 1, isExtensionLineLengthFixed: false,
  textBackgroundFillMode: 0, dimensionFit: 3, postFix: '', alternateDimensioningSuffix: '',
};
const started = new WeakSet<object>();
wrap(DxfTablesSectionReader, '_readDimensionStyle', original => function (this: any, template: any, map: any) {
  if (!started.has(template)) {
    started.add(template);
    Object.assign(template.cadObject, STYLE);
  }
  return original.call(this, template, map);
});

// ------------------------------------------------------------------ table styles

const BORDERS = ['topBorder', 'horizontalInsideBorder', 'bottomBorder', 'leftBorder', 'verticalInsideBorder', 'rightBorder'];
wrap(DxfObjectsSectionReader, '_readTableStyle', original => function (this: any, template: any, map: any) {
  const { code } = this._reader;
  const cell = template.currentCellStyleTemplate?.cellStyle;
  if (cell) {
    if (code === 90) { cell.valueDataType = this._reader.valueAsInt; return true; }
    if (code === 91) { cell.valueUnitType = this._reader.valueAsInt; return true; }
    if (code === 1) { cell.valueFormatString = this._reader.valueAsString; return true; }
    if (code === 62) cell.contentColor = new A.Color(this._reader.valueAsShort);
    if (code >= 284 && code <= 289) { cell[BORDERS[code - 284]].isInvisible = !this._reader.valueAsBool; return true; }
  }
  return original.call(this, template, map);
});
wrap(DxfObjectsSectionWriter, '_writeCellStyle', original => function (this: any, cell: any) {
  // codes 90 and 91 are the kind of value and its unit; the library fills them with something else
  return original.call(this, Object.create(cell, { cellStyleType: { value: cell.valueDataType }, valueDataType: { value: cell.valueUnitType } }));
});

/**
 * Newer files keep the alignment of table cells in another field than older files and DXF do. The library fills only
 * the one it read, so saving to the other kind wrote an alignment that does not exist. Fills both.
 */
export function completeTableStyles(doc: any, rowsOnly: boolean): void {
  const fix = (cell: any, fallback: number) => {
    if (!cell) return;
    const [first, second] = rowsOnly ? ['cellAlignment', 'alignment'] : ['alignment', 'cellAlignment'];
    const ok = (v: unknown) => Number(v) >= 1 && Number(v) <= 9;
    const value = ok(cell[first]) ? cell[first] : ok(cell[second]) ? cell[second] : fallback;
    cell.alignment = cell.cellAlignment = value;
  };
  for (const style of doc.tableStyles ?? []) {
    fix(style.dataCellStyle, 2);
    fix(style.titleCellStyle, 5);
    fix(style.headerCellStyle, 5);
    for (const extra of style.xDictionary ?? []) for (const cell of (extra as any)?.cellStyles ?? []) {
      if (!cell.cellAlignment) cell.cellAlignment = cell.alignment || 5;
    }
  }
}
