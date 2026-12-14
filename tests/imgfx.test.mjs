import test from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../js/imgfx.js';

const grad = () => { const d = new Uint8ClampedArray(256 * 4); for (let i = 0; i < 256; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = i; d[i * 4 + 3] = 255; } return d; };
const px = (r, g, b) => new Uint8ClampedArray([r, g, b, 255]);

test('нулевые настройки не меняют картинку', () => {
  const d = grad(), o = d.slice(); F.process(d, 256, 1, F.defaults());
  let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i] - o[i]));
  assert.ok(m <= 1, 'ошибка ' + m);
});
test('экспозиция +1 EV осветляет середину примерно вдвое в линейном свете', () => {
  const P = F.defaults(); P.exposure = 1; const d = px(100, 100, 100); F.process(d, 1, 1, P);
  assert.ok(d[0] > 130 && d[0] < 150, 'получилось ' + d[0]);
  P.exposure = -1; const e = px(100, 100, 100); F.process(e, 1, 1, P); assert.ok(e[0] < 80);
});
test('насыщенность −100 даёт серый', () => {
  const P = F.defaults(); P.saturation = -100; const d = px(200, 80, 40); F.process(d, 1, 1, P);
  assert.ok(Math.abs(d[0] - d[1]) < 3 && Math.abs(d[1] - d[2]) < 3);
});
test('температура: тёплее → больше красного и меньше синего', () => {
  const P = F.defaults(); P.temp = 60; const d = px(128, 128, 128); F.process(d, 1, 1, P);
  assert.ok(d[0] > 128 && d[2] < 128);
});
test('тени +100 поднимают тёмное, не трогая белое', () => {
  const P = F.defaults(); P.shadows = 100; const d = grad(); F.process(d, 256, 1, P);
  assert.ok(d[60 * 4] > 60 + 8); assert.ok(Math.abs(d[255 * 4] - 255) <= 2);
});
test('контраст раздвигает середину', () => {
  const P = F.defaults(); P.contrast = 60; const d = grad(); F.process(d, 256, 1, P);
  assert.ok(d[200 * 4] > 200 && d[50 * 4] < 50);
});
test('кривая: опускание середины затемняет', () => {
  const P = F.defaults(); P.curves.rgb = [[0, 0], [0.5, 0.3], [1, 1]]; const d = px(128, 128, 128); F.process(d, 1, 1, P);
  assert.ok(d[0] < 100);
  const lut = F.curveLut(P.curves.rgb); for (let i = 1; i < 256; i++) assert.ok(lut[i] >= lut[i - 1] - 1e-6, 'монотонность');
});
test('HSL: сдвиг насыщенности красного не трогает синий', () => {
  const P = F.defaults(); P.hsl.red = [0, -100, 0];
  const r = px(220, 40, 40), b = px(40, 40, 220); F.process(r, 1, 1, P); F.process(b, 1, 1, P);
  assert.ok(Math.abs(r[0] - r[1]) < 25 && b[2] - b[0] > 120);
});
test('виньетка темнит углы, центр остаётся', () => {
  const P = F.defaults(); P.vignette = 80; const w = 41, d = new Uint8ClampedArray(w * w * 4).fill(200);
  F.process(d, w, w, P); assert.ok(d[0] < 140 && Math.abs(d[((20 * w) + 20) * 4] - 200) <= 3);
});
test('резкость усиливает границу', () => {
  const w = 40, d = new Uint8ClampedArray(w * 4 * 4); for (let y = 0; y < 4; y++) for (let x = 0; x < w; x++) { const q = (y * w + x) * 4; d[q] = d[q + 1] = d[q + 2] = x < 20 ? 80 : 160; d[q + 3] = 255; }
  const P = F.defaults(); P.sharpen = 100; F.process(d, w, 4, P);
  assert.ok(d[(1 * w + 21) * 4] > 160 || d[(1 * w + 19) * 4] < 80);
});
test('фильтр с силой 0 равен оригиналу, с силой 1 меняет', () => {
  const P = F.defaults(); assert.deepEqual(F.withFilter(P, 'bw', 0), P);
  assert.equal(F.withFilter(P, 'bw', 1).saturation, -100);
  assert.equal(F.withFilter(P, 'bw', 0.5).saturation, -50);
});
test('пикселизация делает блоки одного цвета', () => {
  const w = 8, d = new Uint8ClampedArray(w * w * 4); for (let i = 0; i < w * w; i++) { d[i * 4] = i * 3; d[i * 4 + 3] = 255; }
  F.pixelate(d, w, w, 0, 0, 8, 8, 4); assert.equal(d[0], d[4]); assert.equal(d[0], d[(1 * w + 1) * 4]);
});
test('гистограмма считает все пиксели', () => {
  const d = grad(); const H = F.histogram(d, 1); assert.equal(H.l.reduce((a, b) => a + b, 0), 256);
});
