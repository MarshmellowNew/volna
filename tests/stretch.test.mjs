import test from 'node:test';
import assert from 'node:assert/strict';
import { wsola, resample, retune } from '../js/stretch.js';

const sr = 44100;
const sine = (f, sec) => { const d = new Float32Array(sr * sec); for (let i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * f * i / sr); return d; };
const freq = (x) => { let z = 0; for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) z++; return z / (x.length / sr); };

test('WSOLA: длина ×2, частота сохраняется', async () => {
  const [o] = await wsola([sine(440, 2)], sr, 2);
  assert.ok(Math.abs(o.length - 4 * sr) < 2);
  assert.ok(Math.abs(freq(o.subarray(sr, 3 * sr)) - 440) < 6, 'freq ' + freq(o.subarray(sr, 3 * sr)));
});
test('WSOLA: ускорение ×2 сохраняет тон', async () => {
  const [o] = await wsola([sine(440, 4)], sr, 0.5);
  assert.ok(Math.abs(o.length - 2 * sr) < 2);
  assert.ok(Math.abs(freq(o.subarray(5000, o.length - 5000)) - 440) < 8);
});
test('сдвиг тона +12 полутонов: частота ×2, длина та же', async () => {
  const [o] = await retune([sine(440, 2)], sr, 1, 12);
  assert.ok(Math.abs(o.length - 2 * sr) < 3);
  assert.ok(Math.abs(freq(o.subarray(2000, o.length - 2000)) - 880) < 12);
});
test('темп ×1.5 + тон без изменений: длина /1.5', async () => {
  const [o] = await retune([sine(300, 3)], sr, 1.5, 0);
  assert.ok(Math.abs(o.length - 2 * sr) < 3);
  assert.ok(Math.abs(freq(o.subarray(3000, o.length - 3000)) - 300) < 8);
});
test('амплитуда не проседает на стыках', async () => {
  const [o] = await wsola([sine(220, 2)], sr, 1.3);
  let m = 0; for (let i = 5000; i < o.length - 5000; i++) m = Math.max(m, Math.abs(o[i]));
  let mn = 1; for (let k = 0; k < 20; k++) { let w = 0; for (let i = 8000 + k * 2000; i < 8000 + k * 2000 + 2000; i++) w = Math.max(w, Math.abs(o[i])); mn = Math.min(mn, w); }
  assert.ok(m < 0.56 && mn > 0.42, `max ${m} minwin ${mn}`);
});
