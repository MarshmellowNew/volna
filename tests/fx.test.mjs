import test from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../js/fx.js';

const sr = 22050;
const sine = (f, sec, a = 0.5) => { const x = new Float32Array(Math.round(sr * sec)); for (let i = 0; i < x.length; i++) x[i] = a * Math.sin(2 * Math.PI * f * i / sr); return x; };
const pk = (x) => { let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return p; };

test('эхо удлиняет и повторяет сигнал', () => {
  const x = new Float32Array(sr); x[0] = 1;
  const [y] = X.echo([x], sr, { delay: 0.25, fb: 0.5, mix: 1 });
  assert.ok(y.length > x.length);
  const d = Math.round(0.25 * sr);
  assert.ok(Math.abs(y[d] - 1) < 1e-6 && Math.abs(y[2 * d] - 0.5) < 1e-6);
});
test('реверб: моно → стерео, есть хвост, конечные значения', () => {
  const x = sine(440, 0.5); const r = X.reverb([x], sr, { room: 0.7, wet: 0.4 });
  assert.equal(r.length, 2); assert.ok(r[0].length > x.length + sr * 0.5);
  assert.ok(r[0].every(Number.isFinite) && pk(r[0]) < 4);
  const tail = r[0].subarray(x.length + 2000); assert.ok(pk(tail) > 1e-4, 'хвост слышен');
});
test('8D даёт стерео с качанием баланса', () => {
  const [L, R] = X.eightD([sine(300, 8)], sr, { period: 4 });
  const e = (a, s, b) => { let v = 0; for (let i = Math.round(s * sr); i < Math.round(b * sr); i++) v += a[i] * a[i]; return v; };
  assert.ok(e(R, 0.5, 1.5) > e(L, 0.5, 1.5) * 1.5, 'в первую четверть звук справа');
  assert.ok(e(L, 2.5, 3.5) > e(R, 2.5, 3.5) * 1.5, 'в третью четверть слева');
});
test('чиптюн и деградация: моно/конечные, уровни квантованы', () => {
  const [c] = X.chiptune([sine(200, 0.3)], sr, { bits: 4, rate: 4000 });
  const lv = new Set(Array.from(c, (v) => v.toFixed(3))); assert.ok(lv.size < 40);
  for (const k of Object.keys(X.DEGRADE)) { const [y] = X.degrade([sine(440, 0.3)], sr, k, 0.7); assert.ok(y.every(Number.isFinite) && pk(y) > 0.01, k); }
});
test('каналы', () => {
  const m = sine(100, 0.1), s = X.toStereo([m], sr, 'dup'); assert.equal(s.length, 2);
  const h = X.toStereo([m], sr, 'haas'); assert.notDeepEqual(Array.from(h[0].slice(0, 200)), Array.from(h[1].slice(0, 200)));
  assert.equal(X.toMono([m, m]).length, 1); assert.deepEqual(X.toMono([m, new Float32Array(m.length)], 'left')[0], m);
});
test('лимитер не даёт превысить потолок, тихое не трогает', () => {
  const x = sine(220, 1, 1.5); const [y] = X.limit([x], sr, -3);
  assert.ok(pk(y) <= Math.pow(10, -3 / 20) + 1e-6);
  const q = sine(220, 1, 0.1); const [z] = X.limit([q], sr, -3);
  assert.ok(Math.abs(pk(z) - 0.1) < 1e-3);
});
test('ACX: уровень RMS около −20 дБ, пик ≤ −3 дБ', () => {
  const x = sine(300, 3, 0.9); const y = X.acxMaster([x], sr), c = X.acxCheck(y, sr);
  assert.ok(c.okRms && c.okPeak, JSON.stringify(c));
});
test('компрессор уменьшает разброс уровней', () => {
  const x = new Float32Array(sr * 2); const a = sine(200, 1, 0.9), b = sine(200, 1, 0.1); x.set(a, 0); x.set(b, sr);
  const [y] = X.compress([x], sr, { thr: -20, ratio: 4, attack: 0.002, release: 0.05 });
  assert.ok(pk(y.subarray(0, sr)) / pk(y.subarray(sr + 2000)) < 9 * 0.8);
});
test('лупер заполняет нужную длину', () => {
  const [y] = X.loopTo([sine(200, 1)], sr, 3.5, 0.05); assert.equal(y.length, Math.round(3.5 * sr)); assert.ok(y.every(Number.isFinite));
});
test('BPM: метроном 120 → ≈120', () => {
  const x = new Float32Array(sr * 20);
  for (let t = 0; t < 20; t += 0.5) for (let i = 0; i < 300; i++) x[Math.round(t * sr) + i] += Math.sin(i * 0.3) * Math.exp(-i / 60);
  const b = X.detectBpm([x], sr); assert.ok(Math.abs(b - 120) < 2.5, 'bpm=' + b);
});
test('тональность: аккорд до-мажор → C major', () => {
  const x = new Float32Array(sr * 6);
  for (const f of [261.63, 329.63, 392, 130.81]) { const s = sine(f, 6, 0.2); for (let i = 0; i < x.length; i++) x[i] += s[i]; }
  const k = X.detectKey([x], sr); assert.equal(k.name, 'C'); assert.equal(k.mode, 'major');
});
test('приглушение: при голосе музыка тише, без голоса — 1', () => {
  const amp = new Float32Array(200).fill(0); for (let i = 50; i < 100; i++) amp[i] = 0.5;  // голос 5–10 с при bps=10
  const pts = X.duckPoints([{ t0: 0, amp, bps: 10 }], 20, { amount: -12 });
  const at = (t) => { for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) { const [a, va] = pts[i - 1], [b, vb] = pts[i]; return va + (vb - va) * (t - a) / (b - a || 1); } return pts[pts.length - 1][1]; };
  assert.ok(at(2) > 0.99 && at(8) < 0.3 && at(18) > 0.97);
});
test('цензура: все типы дают нужную длину', () => {
  const src = sine(300, 0.5);
  for (const k of ['beep', 'noise', 'reverse', 'muffle']) assert.equal(X.censorFill(k, src.length, sr, src).length, src.length);
});
test('ZIP: заголовки и CRC', async () => {
  assert.equal(X.crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  const b = X.zipStore([{ name: 'a.txt', data: new TextEncoder().encode('hello') }, { name: 'б.txt', data: new Uint8Array([1, 2, 3]) }]);
  const u = new Uint8Array(await b.arrayBuffer());
  assert.equal(new DataView(u.buffer).getUint32(0, true), 0x04034b50);
  assert.equal(new DataView(u.buffer).getUint16(u.length - 22 + 10, true), 2);
});
