import test from 'node:test';
import assert from 'node:assert/strict';
import { denoise } from '../js/denoise.js';

const sr = 44100;
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
test('шумодав: шум в паузе падает, тон сохраняется', async () => {
  const n = sr * 4, x = new Float32Array(n);
  let seed = 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (let i = 0; i < n; i++) x[i] = 0.05 * rnd() + (i > sr && i < 3 * sr ? 0.4 * Math.sin(2 * Math.PI * 440 * i / sr) : 0);
  const [y] = await denoise([x], 0.8);
  assert.equal(y.length, n);
  const nb = rms(x, 3.2 * sr | 0, 3.9 * sr | 0), na = rms(y, 3.2 * sr | 0, 3.9 * sr | 0);
  assert.ok(na < nb * 0.4, `noise ${nb} -> ${na}`);
  const tb = rms(x, 1.5 * sr | 0, 2.5 * sr | 0), ta = rms(y, 1.5 * sr | 0, 2.5 * sr | 0);
  assert.ok(ta > tb * 0.85, `tone ${tb} -> ${ta}`);
});
test('шумодав: сила 0 почти не меняет сигнал', async () => {
  const x = new Float32Array(sr).map((_, i) => 0.3 * Math.sin(i / 20));
  const [y] = await denoise([x], 0);
  assert.ok(Math.abs(rms(y, 5000, 30000) - rms(x, 5000, 30000)) < 0.05 * rms(x, 5000, 30000));
});
