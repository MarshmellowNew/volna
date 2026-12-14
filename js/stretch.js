/* Изменение темпа без смены тона (WSOLA) и сдвиг тона. Чистые функции без DOM. */

/* ratio > 1 — медленнее/длиннее. channels: массив Float32Array одинаковой длины. */
export async function wsola(channels, sr, ratio, onProgress) {
  const len = channels[0].length, nCh = channels.length;
  const N = Math.max(256, Math.round(sr * 0.04 / 2) * 2), Hs = N / 2, Ha = Hs / ratio;
  const delta = Math.round(sr * 0.012), dec = 4;
  const L = Math.max(1, Math.ceil(len * ratio));
  const out = channels.map(() => new Float32Array(L + N));
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const mono = new Float32Array(Math.ceil(len / dec));
  for (let i = 0; i < mono.length; i++) { let s = 0; for (let c = 0; c < nCh; c++) s += channels[c][i * dec] || 0; mono[i] = s / nCh; }
  const full = new Float32Array(len);
  for (let i = 0; i < len; i++) { let v = 0; for (let c = 0; c < nCh; c++) v += channels[c][i]; full[i] = v / nCh; }
  const fd = (i) => (i >= 0 && i < len ? full[i] : 0);
  const M = Math.max(8, Math.floor(Hs / dec)), dd = Math.floor(delta / dec);
  const md = (i) => (i >= 0 && i < mono.length ? mono[i] : 0);
  const frames = Math.ceil(L / Hs) + 1;
  let prev = 0;
  const addFrame = (k, p) => {
    const o = k * Hs;
    for (let c = 0; c < nCh; c++) {
      const src = channels[c], dst = out[c];
      if (p >= 0 && p + N <= len) for (let i = 0; i < N; i++) dst[o + i] += win[i] * src[p + i];
      else for (let i = 0; i < N; i++) { const j = p + i; if (j >= 0 && j < len) dst[o + i] += win[i] * src[j]; }
    }
  };
  addFrame(0, 0);
  for (let k = 1; k < frames; k++) {
    const nominal = Math.round(k * Ha), cont = Math.round((prev + Hs) / dec);
    let best = nominal, bs = -Infinity;
    if (nominal < len + N) {
      const pdn = Math.round(nominal / dec);
      for (let pd = pdn - dd; pd <= pdn + dd; pd++) {
        if (pd < 0) continue;
        let dot = 0, en = 1e-9;
        for (let j = 0; j < M; j++) { const a = md(cont + j), b = md(pd + j); dot += a * b; en += b * b; }
        const sc = dot / Math.sqrt(en);
        if (sc > bs) { bs = sc; best = pd * dec; }
      }
    }
    // уточнение на полной частоте дискретизации
    if (bs > -Infinity) {
      const t0 = prev + Hs; let b2 = best, s2 = -Infinity;
      for (let p = best - dec; p <= best + dec; p++) {
        if (p < 0) continue;
        let dot = 0, en = 1e-9;
        for (let j = 0; j < Hs; j += 2) { const a = fd(t0 + j), b = fd(p + j); dot += a * b; en += b * b; }
        const sc = dot / Math.sqrt(en);
        if (sc > s2) { s2 = sc; b2 = p; }
      }
      best = b2;
    }
    addFrame(k, best);
    prev = best;
    if (k % 80 === 0) { onProgress && onProgress(k / frames); await new Promise((r) => setTimeout(r)); }
  }
  return out.map((o) => o.subarray(0, L));
}

/* Передискретизация: factor > 1 — выше тон и короче. Линейная интерполяция. */
export function resample(x, factor) {
  const n = Math.max(1, Math.floor(x.length / factor)), y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * factor, j = Math.floor(p), f = p - j;
    y[i] = (x[j] || 0) * (1 - f) + (x[j + 1] || 0) * f;
  }
  return y;
}

/* tempo: 1 = как есть, 2 = вдвое быстрее. semis: сдвиг тона в полутонах. Длина результата = длина / tempo. */
export async function retune(channels, sr, tempo, semis, onProgress) {
  const f = Math.pow(2, semis / 12);
  let ch = channels;
  const ratio = f / tempo; // растягиваем так, чтобы после передискретизации получился нужный темп
  if (Math.abs(ratio - 1) > 1e-4) ch = await wsola(ch, sr, ratio, onProgress);
  if (Math.abs(f - 1) > 1e-4) ch = ch.map((c) => resample(c, f));
  return ch;
}
