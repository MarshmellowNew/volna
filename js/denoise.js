/* Шумоподавление: спектральное вычитание. Профиль шума берётся из самых тихих кадров самой записи. */
export function fft(re, im, inv) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = 2 * Math.PI / len * (inv ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const a = i + k, b = a + h, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/* strength 0..1. Возвращает новые каналы той же длины. */
export async function denoise(channels, strength, onProgress) {
  const N = 2048, H = N / 2, B = N / 2 + 1;
  const len = channels[0].length, frames = Math.max(1, Math.ceil((len + N) / H));
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  const alpha = 2.6 * strength, floor = 0.02 + 0.3 * (1 - strength);
  const outs = [];
  for (let ci = 0; ci < channels.length; ci++) {
    const x = channels[ci], out = new Float32Array(len + 2 * N);
    // шаг 1: спектры и энергия кадров
    const mags = [], energy = new Float64Array(frames);
    const re = new Float64Array(N), im = new Float64Array(N);
    const spec = [];
    for (let f = 0; f < frames; f++) {
      const s = f * H - H;
      for (let i = 0; i < N; i++) { const j = s + i; re[i] = (j >= 0 && j < len ? x[j] : 0) * win[i]; im[i] = 0; }
      fft(re, im, false);
      const m = new Float32Array(B), p = new Float32Array(B), q = new Float32Array(B);
      let e = 0;
      for (let k = 0; k < B; k++) { m[k] = Math.hypot(re[k], im[k]); p[k] = re[k]; q[k] = im[k]; e += m[k] * m[k]; }
      energy[f] = e; mags.push(m); spec.push([p, q]);
      if (f % 40 === 0) { onProgress && onProgress((ci + f / frames * 0.5) / channels.length); await new Promise((r) => setTimeout(r)); }
    }
    // профиль шума: среднее по 10% самых тихих непустых кадров
    const idx = [...energy.keys()].sort((a, b) => energy[a] - energy[b]);
    const quiet = idx.slice(0, Math.max(3, Math.floor(frames * 0.1)));
    const noise = new Float32Array(B);
    for (const f of quiet) for (let k = 0; k < B; k++) noise[k] += mags[f][k] / quiet.length;
    // шаг 2: усиление с плавностью по времени, обратное преобразование
    let prevG = new Float32Array(B).fill(1);
    for (let f = 0; f < frames; f++) {
      const [p, q] = spec[f], m = mags[f], G = new Float32Array(B);
      for (let k = 0; k < B; k++) {
        let g = m[k] > 1e-9 ? 1 - alpha * noise[k] / m[k] : 0;
        g = Math.max(floor, Math.min(1, g));
        // быстрое открытие, медленное закрытие — меньше «бульканья»
        G[k] = g > prevG[k] ? g : prevG[k] * 0.6 + g * 0.4;
      }
      for (let k = 1; k < B - 1; k++) G[k] = (G[k - 1] + 2 * G[k] + G[k + 1]) / 4;
      for (let k = 0; k < B; k++) { re[k] = p[k] * G[k]; im[k] = q[k] * G[k]; }
      for (let k = 1; k < N / 2; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
      fft(re, im, true);
      const s = f * H - H;
      for (let i = 0; i < N; i++) { const j = s + i; if (j >= 0 && j < len) out[j] += re[i] * win[i]; }
      prevG = G;
      if (f % 40 === 0) { onProgress && onProgress((ci + 0.5 + f / frames * 0.5) / channels.length); await new Promise((r) => setTimeout(r)); }
    }
    outs.push(out.subarray(0, len));
  }
  return outs;
}
