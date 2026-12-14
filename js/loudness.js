/* Громкость по ITU-R BS.1770 / EBU R128: K-фильтр, блоки 400 мс, два гейта. */
function biquad(x, b0, b1, b2, a1, a2) {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o;
  }
  return y;
}
export function kWeight(x, sr) {
  // ступень 1: «полка» (по BS.1770, как в pyloudnorm)
  const G = 3.999843853973347, f1 = 1681.974450955533, Q1 = 0.7071752369554196;
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), K = Math.tan(Math.PI * f1 / sr);
  const a0 = 1 + K / Q1 + K * K;
  const y = biquad(x, (Vh + Vb * K / Q1 + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q1 + K * K) / a0,
    2 * (K * K - 1) / a0, (1 - K / Q1 + K * K) / a0);
  // ступень 2: высокочастотный фильтр
  const f2 = 38.13547087602444, Q2 = 0.5003270373238773, K2 = Math.tan(Math.PI * f2 / sr), h0 = 1 + K2 / Q2 + K2 * K2;
  return biquad(y, 1, -2, 1, 2 * (K2 * K2 - 1) / h0, (1 - K2 / Q2 + K2 * K2) / h0);
}

/* Возвращает { lufs, peakDb } (lufs = -Infinity для тишины). */
export function measure(buf) {
  const sr = buf.sampleRate, n = buf.length, chs = [];
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) { const v = d[i] < 0 ? -d[i] : d[i]; if (v > peak) peak = v; }
    chs.push(kWeight(d, sr));
  }
  const blk = Math.round(0.4 * sr), hop = Math.round(0.1 * sr), ms = [];
  if (n >= blk) {
    // накопленные суммы квадратов по каналам для быстрых блоков
    const cum = chs.map((y) => { const s = new Float64Array(n + 1); for (let i = 0; i < n; i++) s[i + 1] = s[i] + y[i] * y[i]; return s; });
    for (let s = 0; s + blk <= n; s += hop) { let v = 0; for (const cs of cum) v += (cs[s + blk] - cs[s]) / blk; ms.push(v); }
  }
  const L = (v) => -0.691 + 10 * Math.log10(v);
  const abs = ms.filter((v) => v > 0 && L(v) > -70);
  const peakDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
  if (!abs.length) return { lufs: -Infinity, peakDb };
  const rel = L(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const g = abs.filter((v) => L(v) > rel);
  if (!g.length) return { lufs: -Infinity, peakDb };
  return { lufs: L(g.reduce((a, b) => a + b, 0) / g.length), peakDb };
}
