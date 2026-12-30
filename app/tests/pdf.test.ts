import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { PdfContext, parseColor, PdfEnv } from '../src/editor/pdf';

const env: PdfEnv = {
  measure: s => ({ width: s.length * 50, cap: 70 }),
  raster: () => ({ png: Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==', 'base64')), x: 0, y: -1, w: 1, h: 1 }),
};
async function draw(f: (c: PdfContext) => void, mode: 'color' | 'mono' = 'color') {
  const pdf = await PDFDocument.create(), c = await PdfContext.on(pdf, pdf.addPage([200, 100]), env, mode);
  f(c); await c.finish();
  const out = await PDFDocument.load(await pdf.save());
  return out.context.enumerateIndirectObjects().map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream)
    .map(o => { try { return zlib.inflateSync(o.contents).toString('latin1'); } catch { return ''; } }).find(s => s.startsWith('q 0.25 0 0 -0.25 0 100 cm'))!;
}

test('pdf: colors', () => {
  assert.deepEqual(parseColor('#ff0000'), [1, 0, 0, 1]);
  assert.deepEqual(parseColor('rgba(0,0,0,0)'), [0, 0, 0, 0]);
  assert.deepEqual(parseColor('rgb(255,255,0)', 'mono'), [0, 0, 0, 1]);
  assert.deepEqual(parseColor('#fff', 'mono'), [1, 1, 1, 1]);
});

test('pdf: paths follow the transform and dashes scale with it', async () => {
  const s = await draw(c => { c.transform(2, 0, 0, 2, 10, 10); c.setLineDash([3, 1]); c.lineWidth = 2; c.strokeStyle = '#ff0000'; c.beginPath(); c.moveTo(0, 0); c.lineTo(5, 0); c.lineTo(NaN, 1); c.stroke(); });
  assert.match(s, /1 0 0 RG 4 w 0 J 0 j \[6 2\] 0 d\n10 10 m\n20 10 l\nS/);
  assert.ok(!s.includes('NaN'));
});

test('pdf: latin text stays text, other scripts become pictures', async () => {
  const s = await draw(c => { c.font = '100px sans-serif'; c.fillText('Room', 0, 0); c.fillText('مرحبا', 0, 200); });
  assert.match(s, /\/AxF0 [\d.]+ Tf/);
  assert.match(s, /<526F6F6D> Tj/);
  assert.match(s, /\/AxI0 Do/);
});
