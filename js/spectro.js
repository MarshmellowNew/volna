/* Спектрограмма: время по X, частота по Y (логарифмическая шкала), яркость — громкость. */
import { fft } from './denoise.js';

export function spectrogram(x, sr, start, end, W, H) {
  const N = 2048, B = N / 2, img = new Uint8ClampedArray(W * H * 4);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const fmin = 30, fmax = Math.min(sr / 2 - 100, 16000), re = new Float64Array(N), im = new Float64Array(N);
  const i0 = Math.floor(start * sr), i1 = Math.min(x.length, Math.ceil(end * sr));
  const col = new Float32Array(B);
  for (let px = 0; px < W; px++) {
    const c = i0 + Math.floor((px + 0.5) / W * (i1 - i0)), s = c - N / 2;
    for (let i = 0; i < N; i++) { const j = s + i; re[i] = (j >= 0 && j < x.length ? x[j] : 0) * win[i]; im[i] = 0; }
    fft(re, im, false);
    for (let k = 0; k < B; k++) col[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / (N / 4) + 1e-9);
    for (let py = 0; py < H; py++) {
      const f = fmin * Math.pow(fmax / fmin, 1 - py / (H - 1));
      const kb = f / (sr / 2) * B, k0 = Math.max(0, Math.floor(kb - 0.5)), k1 = Math.min(B - 1, Math.ceil(kb + 0.5));
      let d = -200; for (let k = k0; k <= k1; k++) if (col[k] > d) d = col[k];
      const v = Math.max(0, Math.min(1, (d + 90) / 80)), g = Math.round(255 * Math.pow(v, 1.4)), o = (py * W + px) * 4;
      img[o] = img[o + 1] = img[o + 2] = g; img[o + 3] = 255;
    }
  }
  return { img, fmin, fmax };
}
