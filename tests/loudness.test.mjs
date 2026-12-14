import test from 'node:test';
import assert from 'node:assert/strict';
import { measure } from '../js/loudness.js';

const sine = (amp, f, sr, sec) => {
  const n = sr * sec, d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = amp * Math.sin(2 * Math.PI * f * i / sr);
  return { numberOfChannels: 2, length: n, sampleRate: sr, getChannelData: () => d };
};
test('LUFS: стереосинус 1 кГц −20 дБFS ≈ −20 LUFS', () => {
  const r = measure(sine(0.1, 1000, 48000, 5));
  assert.ok(Math.abs(r.lufs - (-20.0)) < 0.15, 'lufs ' + r.lufs);
  assert.ok(Math.abs(r.peakDb + 20) < 0.01);
});
test('LUFS: удвоение амплитуды = +6 дБ', () => {
  const a = measure(sine(0.05, 1000, 44100, 4)).lufs, b = measure(sine(0.1, 1000, 44100, 4)).lufs;
  assert.ok(Math.abs(b - a - 6.02) < 0.05);
});
test('LUFS: тишина', () => {
  assert.equal(measure(sine(0, 1000, 44100, 2)).lufs, -Infinity);
});
