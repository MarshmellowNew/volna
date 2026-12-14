/* Эффекты и анализ без внешних библиотек. Все функции чистые: принимают массивы каналов (Float32Array) и частоту, возвращают новые массивы. */
import { fft } from './denoise.js';

const TAU = Math.PI * 2;
export const db2g = (d) => Math.pow(10, d / 20);
export const g2db = (g) => (g > 1e-9 ? 20 * Math.log10(g) : -180);
const mk = (n) => new Float32Array(n);

/* детерминированный генератор для шума (тесты воспроизводимы) */
export function rng(seed = 1) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/* ---------- фильтры (RBJ) ---------- */
export function biquad(type, f, q, gainDb, sr) {
  const w = TAU * Math.min(f, sr * 0.49) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q), A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
  else if (type === 'low') { const k = 2 * Math.sqrt(A) * al; b0 = A * ((A + 1) - (A - 1) * cs + k); b1 = 2 * A * ((A - 1) - (A + 1) * cs); b2 = A * ((A + 1) - (A - 1) * cs - k); a0 = (A + 1) + (A - 1) * cs + k; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - k; }
  else { const k = 2 * Math.sqrt(A) * al; b0 = A * ((A + 1) + (A - 1) * cs + k); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - k); a0 = (A + 1) - (A - 1) * cs + k; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - k; }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
export function filt(x, c) {
  const [b0, b1, b2, a1, a2] = c, y = mk(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; }
  return y;
}
const each = (chs, fn) => chs.map((x, k) => fn(x, k));

/* ---------- эхо ---------- */
export function echo(chs, sr, { delay = 0.35, fb = 0.4, mix = 0.4 } = {}) {
  fb = Math.min(0.95, Math.max(0, fb));
  const d = Math.max(1, Math.round(delay * sr));
  const rep = fb > 0.01 ? Math.min(30, Math.ceil(Math.log(0.001) / Math.log(fb))) : 1;
  const tail = Math.min(Math.round(12 * sr), d * rep);
  return each(chs, (x) => {
    const n = x.length + tail, y = mk(n), w = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const dry = i < x.length ? x[i] : 0;
      const echoed = i >= d ? w[i - d] : 0;
      w[i] = dry + echoed * fb;
      y[i] = dry + echoed * mix;
    }
    return y;
  });
}

/* ---------- реверберация (Schroeder/Freeverb) ---------- */
const COMB = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], ALL = [556, 441, 341, 225];
export function reverb(chs, sr, { room = 0.6, damp = 0.4, wet = 0.3, pre = 0.01 } = {}) {
  const sc = sr / 44100, fbk = 0.7 + room * 0.28, dmp = damp * 0.4;
  const tailS = Math.round(sr * (0.6 + room * 3.4)), pd = Math.round(pre * sr);
  const mono = chs.length === 1;
  const src = mono ? [chs[0], chs[0]] : [chs[0], chs[1]];
  const n = chs[0].length + tailS + pd;
  const outs = src.map((x, side) => {
    const wetSig = mk(n);
    const inp = mk(n); inp.set(x, pd);
    for (let c = 0; c < COMB.length; c++) {
      const len = Math.round((COMB[c] + (side ? 23 : 0)) * sc), buf = new Float32Array(len);
      let idx = 0, store = 0;
      for (let i = 0; i < n; i++) {
        const o = buf[idx];
        store = o * (1 - dmp) + store * dmp;
        buf[idx] = inp[i] * 0.015 + store * fbk;
        if (++idx >= len) idx = 0;
        wetSig[i] += o;
      }
    }
    for (let a = 0; a < ALL.length; a++) {
      const len = Math.round((ALL[a] + (side ? 23 : 0)) * sc), buf = new Float32Array(len);
      let idx = 0;
      for (let i = 0; i < n; i++) {
        const b = buf[idx], v = wetSig[i];
        buf[idx] = v + b * 0.5; wetSig[i] = b - v;
        if (++idx >= len) idx = 0;
      }
    }
    return wetSig;
  });
  const dryG = 1 - wet * 0.5, outCh = mono ? 2 : chs.length;
  const res = [];
  for (let k = 0; k < outCh; k++) {
    const dry = chs[Math.min(k, chs.length - 1)], y = mk(n), w = outs[Math.min(k, 1)];
    for (let i = 0; i < n; i++) y[i] = (i < dry.length ? dry[i] * dryG : 0) + w[i] * wet * 3.2;
    res.push(y);
  }
  return res;
}

/* ---------- 8D: звук кружит вокруг головы ---------- */
export function eightD(chs, sr, { period = 8, depth = 1 } = {}) {
  const n = chs[0].length, m = mk(n);
  for (let k = 0; k < chs.length; k++) for (let i = 0; i < n; i++) m[i] += chs[k][i] / chs.length;
  const L = mk(n), R = mk(n), maxD = Math.round(0.0007 * sr);
  let lpL = 0, lpR = 0;
  for (let i = 0; i < n; i++) {
    const ph = TAU * i / (period * sr), pan = Math.sin(ph) * depth, front = Math.cos(ph);   // pan>0 — справа; front<0 — сзади
    const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
    const dl = pan > 0 ? Math.round(pan * maxD) : 0, dr = pan < 0 ? Math.round(-pan * maxD) : 0;
    const vl = i - dl >= 0 ? m[i - dl] : 0, vr = i - dr >= 0 ? m[i - dr] : 0;
    const dull = 0.25 + 0.75 * (front * 0.5 + 0.5);      // сзади — глуше
    const aL = 0.15 + 0.85 * Math.min(1, dull + (pan > 0 ? 0 : 0.3)), aR = 0.15 + 0.85 * Math.min(1, dull + (pan < 0 ? 0 : 0.3));
    lpL += (vl * gl - lpL) * aL; lpR += (vr * gr - lpR) * aR;
    L[i] = lpL * 1.35; R[i] = lpR * 1.35;
  }
  return [L, R];
}

/* ---------- 8-бит и «деградация» ---------- */
export function bitcrush(x, sr, { bits = 8, rate = sr } = {}) {
  const y = mk(x.length), lv = Math.pow(2, bits - 1), step = Math.max(1, Math.round(sr / rate));
  let hold = 0;
  for (let i = 0; i < x.length; i++) { if (i % step === 0) hold = Math.round(x[i] * lv) / lv; y[i] = hold; }
  return y;
}
export function chiptune(chs, sr, { bits = 5, rate = 8000 } = {}) {
  const n = chs[0].length, m = mk(n);
  for (let k = 0; k < chs.length; k++) for (let i = 0; i < n; i++) m[i] += chs[k][i] / chs.length;
  const pre = filt(m, biquad('lp', Math.min(rate * 0.45, 12000), 0.7, 0, sr));
  const c = bitcrush(pre, sr, { bits, rate });
  for (let i = 0; i < n; i++) c[i] = Math.max(-1, Math.min(1, c[i] * 1.4));     // жёстче — ближе к квадрату
  return [c];
}
export const DEGRADE = { phone: 'Телефон', radio: 'Радио', vinyl: 'Винил', tape: 'Кассета', lofi: 'Lo-Fi' };
export function degrade(chs, sr, kind = 'lofi', amount = 0.6, seed = 7) {
  const r = rng(seed), a = Math.max(0, Math.min(1, amount));
  return each(chs, (x) => {
    let y = x;
    if (kind === 'phone') { y = filt(filt(y, biquad('hp', 320, 0.8, 0, sr)), biquad('lp', 3300, 0.8, 0, sr)); y = bitcrush(y, sr, { bits: Math.round(12 - 5 * a), rate: 8000 }); y = y.map((v) => Math.tanh(v * (1 + a * 3))); }
    else if (kind === 'radio') { y = filt(filt(y, biquad('hp', 200, 0.7, 0, sr)), biquad('lp', 5500, 0.7, 0, sr)); y = y.map((v) => Math.tanh(v * (1 + a * 4)) * 0.8 + (r() - 0.5) * 0.02 * a); }
    else if (kind === 'vinyl') {
      y = filt(filt(y, biquad('lp', 12000 - 6000 * a, 0.7, 0, sr)), biquad('hp', 35, 0.7, 0, sr));
      const o = mk(y.length); let pop = 0;
      for (let i = 0; i < y.length; i++) {
        if (r() < 0.00003 * (0.3 + a * 3)) pop = (r() - 0.5) * 1.2 * (0.4 + a * 0.6);
        pop *= 0.9;
        o[i] = y[i] + pop + (r() - 0.5) * 0.012 * a;
      }
      y = o;
    } else if (kind === 'tape') {
      const o = mk(y.length), dep = (0.0006 + 0.0016 * a) * sr; let lp = 0;
      for (let i = 0; i < y.length; i++) {
        const d = dep * (1 + Math.sin(TAU * 0.6 * i / sr) * 0.6 + Math.sin(TAU * 6.3 * i / sr) * 0.12), p = i - d, i0 = Math.floor(p), fr = p - i0;
        const v = i0 >= 0 && i0 + 1 < y.length ? y[i0] * (1 - fr) + y[i0 + 1] * fr : 0;
        lp += (v - lp) * 0.55; o[i] = Math.tanh(lp * (1 + a)) + (r() - 0.5) * 0.02 * a;
      }
      y = filt(o, biquad('lp', 9000 - 3500 * a, 0.7, 0, sr));
    } else { y = filt(y, biquad('lp', 6500 - 3500 * a, 0.7, 0, sr)); y = bitcrush(y, sr, { bits: Math.round(12 - 6 * a), rate: sr / (1 + Math.round(a * 4)) }); }
    return y;
  });
}

/* ---------- каналы ---------- */
export function toStereo(chs, sr, mode = 'dup', width = 0.5) {
  if (chs.length >= 2) return chs.slice(0, 2);
  const x = chs[0];
  if (mode === 'dup') return [x.slice(), x.slice()];
  const d = Math.max(1, Math.round((0.004 + 0.02 * width) * sr)), L = mk(x.length), R = mk(x.length);
  for (let i = 0; i < x.length; i++) { L[i] = x[i]; R[i] = i >= d ? x[i - d] : 0; }
  return [L, R];
}
export function toMono(chs, mode = 'mix') {
  if (mode === 'left') return [chs[0].slice()];
  if (mode === 'right') return [(chs[1] || chs[0]).slice()];
  const n = chs[0].length, m = mk(n);
  for (let k = 0; k < chs.length; k++) for (let i = 0; i < n; i++) m[i] += chs[k][i] / chs.length;
  return [m];
}

/* ---------- динамика ---------- */
export function compress(chs, sr, { thr = -20, ratio = 3, attack = 0.01, release = 0.15, makeup = 0 } = {}) {
  const n = chs[0].length, aA = Math.exp(-1 / (attack * sr)), aR = Math.exp(-1 / (release * sr)), mg = db2g(makeup);
  const out = chs.map(() => mk(n)); let env = 0;
  for (let i = 0; i < n; i++) {
    let pk = 0; for (let k = 0; k < chs.length; k++) { const v = Math.abs(chs[k][i]); if (v > pk) pk = v; }
    env = pk > env ? aA * env + (1 - aA) * pk : aR * env + (1 - aR) * pk;
    const lv = g2db(env), over = lv - thr, red = over > 0 ? over * (1 - 1 / ratio) : 0, g = db2g(-red) * mg;
    for (let k = 0; k < chs.length; k++) out[k][i] = chs[k][i] * g;
  }
  return out;
}
/* Лимитер с упреждением: пик после обработки не выше потолка (по выборкам). */
export function limit(chs, sr, ceilDb = -1, look = 0.005) {
  const n = chs[0].length, L = Math.max(2, Math.round(look * sr)), ceil = db2g(ceilDb), g = new Float32Array(n);
  for (let i = 0; i < n; i++) { let pk = 0; for (let k = 0; k < chs.length; k++) { const v = Math.abs(chs[k][i]); if (v > pk) pk = v; } g[i] = pk > ceil ? ceil / pk : 1; }
  // скользящий минимум вперёд на L, затем скользящее среднее назад на L → результат ≤ g в каждой точке
  const mn = new Float32Array(n), dq = new Int32Array(n); let h = 0, t = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (t > h && g[dq[t - 1]] >= g[i]) t--;
    dq[t++] = i;
    while (dq[h] > i + L - 1) h++;
    mn[i] = g[dq[h]];
  }
  const sm = new Float32Array(n); let acc = 0;
  for (let i = 0; i < n; i++) { acc += mn[i]; if (i >= L) acc -= mn[i - L]; sm[i] = acc / Math.min(L, i + 1); }
  // при i<L среднее по неполному окну ≥ ... безопасно ограничиваем явно
  return chs.map((x) => { const y = mk(n); for (let i = 0; i < n; i++) { let v = x[i] * Math.min(sm[i], g[i] < 1 ? g[i] : 1); const c = ceil; if (v > c) v = c; else if (v < -c) v = -c; y[i] = v; } return y; });
}
export function rmsDb(chs) {
  let s = 0, n = 0;
  for (const x of chs) for (let i = 0; i < x.length; i++) { s += x[i] * x[i]; n++; }
  return n ? 10 * Math.log10(s / n + 1e-18) : -180;
}
export function peakDb(chs) {
  let p = 0; for (const x of chs) for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > p) p = v; }
  return g2db(p);
}
/* Самый тихий участок (200 мс) — оценка уровня шума для ACX. */
export function noiseFloorDb(chs, sr) {
  const w = Math.round(0.2 * sr), n = chs[0].length, vals = [];
  for (let s = 0; s + w <= n; s += w) { let e = 0; for (const x of chs) for (let i = s; i < s + w; i++) e += x[i] * x[i]; vals.push(e / (w * chs.length)); }
  if (!vals.length) return -180;
  vals.sort((a, b) => a - b);
  return 10 * Math.log10(vals[Math.floor(vals.length * 0.05)] + 1e-18);
}
export function scale(chs, k) { return chs.map((x) => { const y = mk(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] * k; return y; }); }

/* ---------- пресеты обработки ---------- */
export function enhanceVoice(chs, sr) {
  let y = each(chs, (x) => filt(filt(filt(x, biquad('hp', 80, 0.7, 0, sr)), biquad('peak', 3000, 0.9, 3, sr)), biquad('high', 9000, 0.7, 1.5, sr)));
  y = compress(y, sr, { thr: -24, ratio: 2.5, attack: 0.01, release: 0.2, makeup: 0 });
  return y;
}
export function enhanceMusic(chs, sr) {
  return each(chs, (x) => filt(filt(x, biquad('low', 90, 0.7, 1.5, sr)), biquad('high', 8000, 0.7, 2, sr)));
}
/* Цель громкости по LUFS: measureFn(chs,sr) → lufs. */
export function masterTo(chs, sr, lufs, ceilDb, measureFn) {
  const m = measureFn(chs, sr);
  let y = isFinite(m) ? scale(chs, db2g(lufs - m)) : chs;
  return limit(y, sr, ceilDb);
}
/* ACX: RMS −23…−18 дБ, пик ≤ −3 дБ, шум ≤ −60 дБ. */
export function acxMaster(chs, sr) {
  const y = limit(scale(chs, db2g(-20 - rmsDb(chs))), sr, -3.2);
  return y;
}
export function acxCheck(chs, sr) {
  const rms = rmsDb(chs), pk = peakDb(chs), nf = noiseFloorDb(chs, sr);
  return { rms, peak: pk, noise: nf, okRms: rms >= -23.2 && rms <= -17.8, okPeak: pk <= -3, okNoise: nf <= -60 };
}

/* ---------- лупер / удлинение ---------- */
export function loopTo(chs, sr, target, xf = 0.05) {
  const n = chs[0].length, N = Math.max(n, Math.round(target * sr)), X = Math.min(Math.round(xf * sr), Math.floor(n / 2) - 1);
  return each(chs, (x) => {
    const y = mk(N); let pos = 0;
    const step = n - Math.max(0, X);
    for (let rep = 0; pos < N; rep++) {
      for (let i = 0; i < n && pos + i < N; i++) {
        const o = pos + i;
        if (rep > 0 && i < X) { const f = i / X, a = Math.cos(f * Math.PI / 2), b = Math.sin(f * Math.PI / 2); y[o] = y[o] * a + x[i] * b; }
        else y[o] = x[i];
      }
      pos += step;
    }
    return y;
  });
}

/* ---------- анализ: BPM и тональность ---------- */
export function detectBpm(chs, sr) {
  const n = chs[0].length, hop = 256, win = 1024, nb = Math.floor((n - win) / hop);
  if (nb < 64) return null;
  const en = new Float64Array(nb);
  for (let b = 0; b < nb; b++) { let e = 0; for (let k = 0; k < chs.length; k++) { const x = chs[k]; for (let i = b * hop; i < b * hop + win; i++) e += x[i] * x[i]; } en[b] = Math.sqrt(e / win); }
  const fl = new Float64Array(nb);
  for (let b = 1; b < nb; b++) fl[b] = Math.max(0, en[b] - en[b - 1]);
  for (let b = nb - 2; b > 0; b--) fl[b] = (fl[b - 1] + 2 * fl[b] + fl[b + 1]) / 4;
  let mean = 0; for (const v of fl) mean += v; mean /= nb;
  for (let b = 0; b < nb; b++) fl[b] -= mean;
  const fps = sr / hop, lo = Math.floor(fps * 60 / 200), hi = Math.ceil(fps * 60 / 60);
  let best = -1, bv = -Infinity; const sc = [];
  for (let l = lo; l <= hi; l++) {
    let s = 0; for (let i = 0; i + l < nb; i++) s += fl[i] * fl[i + l];
    s /= (nb - l);
    const bpm = 60 * fps / l, w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));    // мягкое предпочтение 80–160
    sc.push([l, s * w]); if (s * w > bv) { bv = s * w; best = l; }
  }
  if (best < 0 || bv <= 0) return null;
  // параболическое уточнение
  const i = sc.findIndex((q) => q[0] === best); let l = best;
  if (i > 0 && i < sc.length - 1) { const a = sc[i - 1][1], b = sc[i][1], c = sc[i + 1][1], d = a - 2 * b + c; if (d < 0) l = best + 0.5 * (a - c) / d; }
  return 60 * fps / l;
}
const PC = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export function detectKey(chs, sr) {
  const N = 8192, n = chs[0].length, chroma = new Float64Array(12);
  const step = Math.max(N, Math.floor((n - N) / 60));
  for (let s = 0; s + N <= n; s += step) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) { let v = 0; for (let k = 0; k < chs.length; k++) v += chs[k][s + i]; re[i] = v / chs.length * (0.5 - 0.5 * Math.cos(TAU * i / N)); }
    fft(re, im, false);
    for (let k = 1; k < N / 2; k++) {
      const f = k * sr / N; if (f < 65 || f > 2000) continue;
      const m = Math.hypot(re[k], im[k]), pc = ((Math.round(12 * Math.log2(f / 440) + 69) % 12) + 12) % 12;
      chroma[pc] += m;
    }
  }
  let tot = 0; for (const v of chroma) tot += v; if (tot <= 0) return null;
  const corr = (prof, sh) => { let ma = 0, mb = 0; for (let i = 0; i < 12; i++) { ma += chroma[(i + sh) % 12]; mb += prof[i]; } ma /= 12; mb /= 12; let nu = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { const a = chroma[(i + sh) % 12] - ma, b = prof[i] - mb; nu += a * b; da += a * a; db += b * b; } return nu / Math.sqrt(da * db + 1e-18); };
  let best = null;
  for (let sh = 0; sh < 12; sh++) for (const [prof, mode] of [[MAJ, 'major'], [MIN, 'minor']]) { const c = corr(prof, sh); if (!best || c > best.score) best = { tonic: sh, mode, score: c }; }
  return { name: PC[best.tonic], mode: best.mode, score: best.score };
}

/* ---------- авто-приглушение: огибающая голоса → точки громкости музыки ---------- */
/* voice: массив [{t0, amp: Float32Array|number[], bps}] — пики по времени; возвращает [[t, множитель]] на сетке 50 мс. */
export function duckPoints(activity, T, { amount = -12, attack = 0.25, release = 0.6, thr = 0.02, step = 0.05 } = {}) {
  const N = Math.ceil(T / step) + 1, act = new Uint8Array(N);
  for (const v of activity) {
    const { t0, amp, bps } = v;
    for (let i = 0; i < amp.length; i++) {
      if (amp[i] < thr) continue;
      const t = t0 + i / bps, k = Math.round(t / step);
      if (k >= 0 && k < N) act[k] = 1;
    }
  }
  // заполняем короткие промежутки (слова), чтобы музыка не «дышала»
  const hold = Math.round(0.35 / step); let last = -1e9;
  const on = new Uint8Array(N);
  for (let i = 0; i < N; i++) { if (act[i]) last = i; on[i] = i - last <= hold ? 1 : 0; }
  const low = db2g(amount), pts = []; let g = 1;
  const ka = Math.min(1, step / attack), kr = Math.min(1, step / release);
  for (let i = 0; i < N; i++) {
    const target = on[i] ? low : 1;
    g += (target - g) * (target < g ? ka : kr);
    pts.push([+(i * step).toFixed(3), +g.toFixed(4)]);
  }
  // прореживаем: отрезок продлевается, пока все точки внутри него ближе 0,01 к прямой
  const out = [pts[0]]; let a = 0;
  while (a < pts.length - 1) {
    let j = a + 1;
    while (j + 1 < pts.length) {
      const e = j + 1; let ok = true;
      for (let k = a + 1; k <= j; k++) { const f = (pts[k][0] - pts[a][0]) / (pts[e][0] - pts[a][0]), v = pts[a][1] + (pts[e][1] - pts[a][1]) * f; if (Math.abs(v - pts[k][1]) > 0.01) { ok = false; break; } }
      if (!ok) break; j = e;
    }
    out.push(pts[j]); a = j;
  }
  return out;
}

/* ---------- замены для цензуры ---------- */
export function censorFill(kind, n, sr, src) {
  const y = mk(n), r = rng(3), fade = Math.min(Math.floor(0.005 * sr), n >> 1);
  for (let i = 0; i < n; i++) {
    const e = Math.min(1, i / (fade || 1), (n - 1 - i) / (fade || 1));
    let v = 0;
    if (kind === 'beep') v = 0.35 * Math.sin(TAU * 1000 * i / sr);
    else if (kind === 'noise') v = (r() * 2 - 1) * 0.25;
    else if (kind === 'reverse') v = src ? src[n - 1 - i] : 0;
    else if (kind === 'muffle') v = src ? src[i] : 0;
    y[i] = v * Math.max(0, e);
  }
  if (kind === 'muffle') return filt(filt(y, biquad('lp', 350, 0.7, 0, sr)), biquad('lp', 350, 0.7, 0, sr)).map((v) => v * 1.2);
  return y;
}

/* ---------- ZIP без сжатия (для глав) ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
export function zipStore(files) {                       // files: [{name, data: Uint8Array}]
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true);
    h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), nm, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true);
    c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + f.data.length;
  }
  let cs = 0; for (const p of central) cs += p.length;
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
