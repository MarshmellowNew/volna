/* Обработка изображений без библиотек: тон, цвет, кривые, HSL, детали, эффекты. Работает с RGBA-массивами (Uint8ClampedArray). */
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const HSL_BANDS = [['red', 'Красный', 0], ['orange', 'Оранжевый', 30], ['yellow', 'Жёлтый', 60], ['green', 'Зелёный', 120], ['aqua', 'Голубой', 180], ['blue', 'Синий', 240], ['purple', 'Фиолетовый', 275], ['magenta', 'Пурпурный', 320]];
export const defaults = () => ({
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, fade: 0,
  temp: 0, tint: 0, saturation: 0, vibrance: 0,
  hsl: Object.fromEntries(HSL_BANDS.map(([k]) => [k, [0, 0, 0]])),
  curves: { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] },
  grade: { sh: 0, ss: 0, hh: 0, hs: 0 },   // тени/света: оттенок 0–360 и насыщенность 0–100
  clarity: 0, sharpen: 0, vignette: 0, grain: 0,
});
export const clone = (p) => JSON.parse(JSON.stringify(p));
const isId = (pts) => pts.length === 2 && pts[0][0] === 0 && pts[0][1] === 0 && pts[1][0] === 1 && pts[1][1] === 1;

/* Кривая через монотонный кубический сплайн (Fritsch–Carlson) → таблица на 256 значений. */
export function curveLut(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0]), n = p.length, lut = new Float32Array(256);
  if (n < 2 || isId(p)) { for (let i = 0; i < 256; i++) lut[i] = i / 255; return lut; }
  const dx = [], dy = [], m = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = Math.max(1e-6, p[i + 1][0] - p[i][0]); dy[i] = p[i + 1][1] - p[i][1]; m[i] = dy[i] / dx[i]; }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  t[n - 1] = m[n - 2];
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  for (let k = 0; k < 256; k++) {
    const x = k / 255; let i = 0;
    while (i < n - 2 && x > p[i + 1][0]) i++;
    if (x <= p[0][0]) { lut[k] = clamp(p[0][1]); continue; }
    if (x >= p[n - 1][0]) { lut[k] = clamp(p[n - 1][1]); continue; }
    const h = dx[i], s = (x - p[i][0]) / h, s2 = s * s, s3 = s2 * s;
    lut[k] = clamp((2 * s3 - 3 * s2 + 1) * p[i][1] + (s3 - 2 * s2 + s) * h * t[i] + (-2 * s3 + 3 * s2) * p[i + 1][1] + (s3 - s2) * h * t[i + 1]);
  }
  return lut;
}
const toLin = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; toLin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
const toSrgb = (l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055);
const bump = (x, c, s) => Math.exp(-(((x - c) / s) ** 2));
const smooth = (x) => x * x * (3 - 2 * x);

/* Тоновая кривая: тени, света, чёрные, белые, контраст, матовость — в гамма-пространстве. */
export function toneFn(P) {
  const sh = P.shadows / 100, hi = P.highlights / 100, bl = P.blacks / 100, wh = P.whites / 100, c = P.contrast / 100, f = P.fade / 100;
  return (x) => {
    let y = x + 0.28 * sh * bump(x, 0.25, 0.22) + 0.28 * hi * bump(x, 0.75, 0.22) + 0.14 * bl * bump(x, 0.02, 0.16) + 0.14 * wh * bump(x, 0.98, 0.16);
    y = clamp(y);
    y = c >= 0 ? y + c * (smooth(y) - y) * 1.6 : 0.5 + (y - 0.5) * (1 + c * 0.9);
    y = clamp(y);
    return f ? y * (1 - 0.22 * f) + 0.22 * f * 0.9 * (1 - y) * 0 + 0.2 * f : y;
  };
}
/* Три таблицы 256→256 (R, G, B): экспозиция, баланс белого, тон и кривые сразу. */
export function buildLuts(P) {
  const ev = Math.pow(2, P.exposure), t = P.temp / 100, ti = P.tint / 100;
  const mul = [ev * (1 + 0.3 * t) * (1 + 0.08 * ti), ev * (1 - 0.2 * ti), ev * (1 - 0.3 * t) * (1 + 0.08 * ti)];
  const tone = toneFn(P), cm = curveLut(P.curves.rgb), cc = [curveLut(P.curves.r), curveLut(P.curves.g), curveLut(P.curves.b)];
  return [0, 1, 2].map((ch) => {
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
      let x = clamp(toSrgb(clamp(toLin[v] * mul[ch], 0, 1)));
      x = tone(x);
      x = cm[Math.round(clamp(x) * 255)];
      x = cc[ch][Math.round(clamp(x) * 255)];
      lut[v] = Math.round(clamp(x) * 255);
    }
    return lut;
  });
}
const needsHsl = (P) => P.saturation || P.vibrance || Object.values(P.hsl).some((a) => a[0] || a[1] || a[2]) || P.grade.ss || P.grade.hs;
export const isNeutral = (P) => {
  const D = defaults();
  return JSON.stringify(P) === JSON.stringify(D);
};

function rgb2hsl(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (d < 1e-6) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hue2(p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }
function hsl2rgb(h, s, l) {
  if (s <= 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, k = (((h % 360) + 360) % 360) / 360;
  return [hue2(p, q, k + 1 / 3), hue2(p, q, k), hue2(p, q, k - 1 / 3)];
}
const hueRgb = (h) => hsl2rgb(h, 1, 0.5);

/* Размытие «ящиком» по горизонтали и вертикали, одним каналом. */
export function boxBlur(src, w, h, r) {
  r = Math.max(1, Math.round(r));
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    let a = 0; const o = y * w;
    for (let x = -r; x <= r; x++) a += src[o + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) { tmp[o + x] = a * k; a += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)]; }
  }
  for (let x = 0; x < w; x++) {
    let a = 0;
    for (let y = -r; y <= r; y++) a += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = a * k; a += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
  }
  return out;
}
let NOISE = null;
function noise() { if (NOISE) return NOISE; NOISE = new Float32Array(256 * 256); let s = 12345; for (let i = 0; i < NOISE.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; NOISE[i] = (s / 4294967296 + ((s >>> 7) % 1000) / 1000) / 2 - 0.5; } return NOISE; }

/* Применить все настройки к data (RGBA) на месте. */
export function process(data, w, h, P) {
  const L = buildLuts(P), n = w * h;
  for (let i = 0, q = 0; i < n; i++, q += 4) { data[q] = L[0][data[q]]; data[q + 1] = L[1][data[q + 1]]; data[q + 2] = L[2][data[q + 2]]; }
  if (needsHsl(P)) {
    const sat = 1 + P.saturation / 100, vib = P.vibrance / 100, g = P.grade;
    const bands = HSL_BANDS.map(([k, , c]) => ({ c, v: P.hsl[k] })).filter((b) => b.v[0] || b.v[1] || b.v[2]);
    const sc = hueRgb(g.sh), hc = hueRgb(g.hh);
    for (let q = 0; q < n * 4; q += 4) {
      let [hh, s, l] = rgb2hsl(data[q] / 255, data[q + 1] / 255, data[q + 2] / 255);
      if (bands.length && s > 0.02) {
        let dh = 0, ds = 0, dl = 0;
        for (const b of bands) { let d = Math.abs(hh - b.c); if (d > 180) d = 360 - d; const wgt = d < 45 ? 1 - d / 45 : 0; if (wgt) { dh += wgt * b.v[0] * 0.3; ds += wgt * b.v[1] / 100; dl += wgt * b.v[2] / 400; } }
        hh += dh; s = clamp(s * (1 + ds)); l = clamp(l + dl * s * 2);
      }
      if (vib) s = clamp(s * (1 + vib * (1 - s)));
      s = clamp(s * sat);
      let [r, gg, b] = hsl2rgb(hh, s, l);
      if (g.ss || g.hs) {
        const sw = (1 - l) * (1 - l) * (g.ss / 100) * 0.35, hw = l * l * (g.hs / 100) * 0.35;
        r += (sc[0] - 0.5) * sw + (hc[0] - 0.5) * hw; gg += (sc[1] - 0.5) * sw + (hc[1] - 0.5) * hw; b += (sc[2] - 0.5) * sw + (hc[2] - 0.5) * hw;
      }
      data[q] = clamp(r) * 255 + 0.5; data[q + 1] = clamp(gg) * 255 + 0.5; data[q + 2] = clamp(b) * 255 + 0.5;
    }
  }
  if (P.clarity || P.sharpen) {
    const Y = new Float32Array(n);
    for (let i = 0, q = 0; i < n; i++, q += 4) Y[i] = 0.299 * data[q] + 0.587 * data[q + 1] + 0.114 * data[q + 2];
    const add = new Float32Array(n);
    if (P.clarity) {
      const bl = boxBlur(boxBlur(Y, w, h, Math.max(4, Math.max(w, h) / 40)), w, h, Math.max(4, Math.max(w, h) / 40)), k = P.clarity / 100 * 0.9;
      for (let i = 0; i < n; i++) { const m = 1 - Math.abs(Y[i] / 127.5 - 1) * 0.6; add[i] += (Y[i] - bl[i]) * k * m; }
    }
    if (P.sharpen) {
      const bl = boxBlur(Y, w, h, Math.max(1, Math.max(w, h) / 900)), k = P.sharpen / 100 * 1.8;
      for (let i = 0; i < n; i++) add[i] += (Y[i] - bl[i]) * k;
    }
    for (let i = 0, q = 0; i < n; i++, q += 4) { const a = add[i]; data[q] += a; data[q + 1] += a; data[q + 2] += a; }
  }
  if (P.vignette) {
    const v = P.vignette / 100, cx = w / 2, cy = h / 2, md = Math.hypot(cx, cy);
    for (let y = 0, q = 0; y < h; y++) for (let x = 0; x < w; x++, q += 4) {
      const d = Math.hypot(x - cx, y - cy) / md, t = smooth(clamp((d - 0.35) / 0.65)), f = v > 0 ? 1 - v * 0.85 * t : 1 - v * 0.9 * t;
      data[q] *= f; data[q + 1] *= f; data[q + 2] *= f;
    }
  }
  if (P.grain) {
    const nz = noise(), a = P.grain / 100 * 70;
    for (let y = 0, q = 0; y < h; y++) for (let x = 0; x < w; x++, q += 4) { const d = nz[((y & 255) << 8) | (x & 255)] * a; data[q] += d; data[q + 1] += d; data[q + 2] += d; }
  }
  return data;
}

export function histogram(data, step = 4) {
  const H = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), l: new Uint32Array(256) };
  for (let q = 0; q < data.length; q += 4 * step) {
    H.r[data[q]]++; H.g[data[q + 1]]++; H.b[data[q + 2]]++;
    H.l[Math.round(0.299 * data[q] + 0.587 * data[q + 1] + 0.114 * data[q + 2])]++;
  }
  return H;
}

/* ---------- фильтры: набор правок, который накладывается на ручные настройки ---------- */
export const FILTERS = [
  ['none', 'Оригинал', {}],
  ['bw', 'Ч/б', { saturation: -100, contrast: 18 }],
  ['noir', 'Нуар', { saturation: -100, contrast: 45, blacks: -25, vignette: 35, grain: 25 }],
  ['warm', 'Тёплый', { temp: 28, tint: 4, vibrance: 15 }],
  ['cool', 'Холодный', { temp: -30, tint: -3, contrast: 8 }],
  ['vivid', 'Яркий', { vibrance: 45, saturation: 12, contrast: 14, clarity: 12 }],
  ['matte', 'Матовый', { fade: 45, contrast: -8, saturation: -10, blacks: 20 }],
  ['film', 'Плёнка', { fade: 25, grain: 30, temp: 10, contrast: 10, grade: { sh: 200, ss: 14, hh: 40, hs: 14 } }],
  ['cine', 'Кино', { contrast: 18, saturation: -8, grade: { sh: 195, ss: 40, hh: 32, hs: 32 } }],
  ['vintage', 'Винтаж', { fade: 38, temp: 22, saturation: -25, vignette: 30, grain: 18 }],
  ['drama', 'Драма', { contrast: 30, clarity: 45, highlights: -30, shadows: 18, saturation: -12, vignette: 18 }],
  ['sepia', 'Сепия', { saturation: -100, temp: 45, tint: 10, fade: 12, grade: { sh: 30, ss: 55, hh: 40, hs: 40 } }],
];
const addDeep = (a, b, k) => {
  for (const key of Object.keys(b)) {
    if (typeof b[key] === 'number') a[key] = (a[key] || 0) + b[key] * k;
    else if (b[key] && typeof b[key] === 'object' && !Array.isArray(b[key])) { a[key] = a[key] || {}; addDeep(a[key], b[key], k); }
  }
};
/* Итоговые параметры = ручные + фильтр × сила (0…1). Кривые берутся как есть. */
export function withFilter(P, filterId, k = 1) {
  const f = FILTERS.find((x) => x[0] === filterId);
  if (!f || !Object.keys(f[2]).length || !k) return P;
  const R = clone(P);
  addDeep(R, f[2], k);
  for (const key of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temp', 'tint', 'saturation', 'vibrance', 'clarity', 'vignette']) R[key] = Math.max(-100, Math.min(100, R[key]));
  for (const key of ['fade', 'grain', 'sharpen']) R[key] = Math.max(0, Math.min(100, R[key]));
  R.grade.sh = ((R.grade.sh % 360) + 360) % 360; R.grade.hh = ((R.grade.hh % 360) + 360) % 360;
  R.grade.ss = Math.max(0, Math.min(100, R.grade.ss)); R.grade.hs = Math.max(0, Math.min(100, R.grade.hs));
  return R;
}

/* Пикселизация и размытие области (для цензуры). */
export function pixelate(data, w, h, rx, ry, rw, rh, size) {
  size = Math.max(2, Math.round(size));
  for (let y = ry; y < ry + rh; y += size) for (let x = rx; x < rx + rw; x += size) {
    let r = 0, g = 0, b = 0, c = 0; const xe = Math.min(x + size, rx + rw, w), ye = Math.min(y + size, ry + rh, h);
    for (let yy = y; yy < ye; yy++) for (let xx = x; xx < xe; xx++) { const q = (yy * w + xx) * 4; r += data[q]; g += data[q + 1]; b += data[q + 2]; c++; }
    if (!c) continue; r /= c; g /= c; b /= c;
    for (let yy = y; yy < ye; yy++) for (let xx = x; xx < xe; xx++) { const q = (yy * w + xx) * 4; data[q] = r; data[q + 1] = g; data[q + 2] = b; }
  }
}
export function blurRegion(data, w, h, rx, ry, rw, rh, radius) {
  rw = Math.min(rw, w - rx); rh = Math.min(rh, h - ry); if (rw < 2 || rh < 2) return;
  for (let ch = 0; ch < 3; ch++) {
    const s = new Float32Array(rw * rh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) s[y * rw + x] = data[((ry + y) * w + rx + x) * 4 + ch];
    const b = boxBlur(boxBlur(boxBlur(s, rw, rh, radius), rw, rh, radius), rw, rh, radius);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) data[((ry + y) * w + rx + x) * 4 + ch] = b[y * rw + x];
  }
}
