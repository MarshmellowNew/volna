/* Кодировщик FLAC (без потерь): фиксированные предсказатели 0–4 + кодирование Райса. Только JS. */
class Bits {
  constructor() { this.buf = new Uint8Array(1 << 16); this.n = 0; this.acc = 0; this.nb = 0; }
  _put(b) { if (this.n >= this.buf.length) { const t = new Uint8Array(this.buf.length * 2); t.set(this.buf); this.buf = t; } this.buf[this.n++] = b; }
  write(v, bits) { // до 32 бит
    while (bits > 0) {
      const take = Math.min(bits, 8 - this.nb), sh = bits - take;
      this.acc = (this.acc << take) | (Math.floor(v / Math.pow(2, sh)) & ((1 << take) - 1));
      this.nb += take; bits -= take;
      v = v - Math.floor(v / Math.pow(2, sh)) * Math.pow(2, sh);
      if (this.nb === 8) { this._put(this.acc & 255); this.acc = 0; this.nb = 0; }
    }
  }
  signed(v, bits) { this.write(v < 0 ? v + Math.pow(2, bits) : v, bits); }
  unary(q) { for (let i = 0; i < q; i++) this.write(0, 1); this.write(1, 1); }
  align() { if (this.nb) this.write(0, 8 - this.nb); }
  bytes() { return this.buf.subarray(0, this.n); }
}
const CRC8 = (() => { const t = new Uint8Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 128 ? ((c << 1) ^ 0x07) & 255 : (c << 1) & 255; t[i] = c; } return t; })();
const CRC16 = (() => { const t = new Uint16Array(256); for (let i = 0; i < 256; i++) { let c = i << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff; t[i] = c; } return t; })();
const crc8 = (a) => { let c = 0; for (const b of a) c = CRC8[c ^ b]; return c; };
const crc16 = (a) => { let c = 0; for (const b of a) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ b]; return c; };

function utf8Frame(n) { // номер кадра в «UTF-8»
  if (n < 0x80) return [n];
  if (n < 0x800) return [0xC0 | (n >> 6), 0x80 | (n & 63)];
  if (n < 0x10000) return [0xE0 | (n >> 12), 0x80 | ((n >> 6) & 63), 0x80 | (n & 63)];
  if (n < 0x200000) return [0xF0 | (n >> 18), 0x80 | ((n >> 12) & 63), 0x80 | ((n >> 6) & 63), 0x80 | (n & 63)];
  return [0xF8 | (n >> 24), 0x80 | ((n >> 18) & 63), 0x80 | ((n >> 12) & 63), 0x80 | ((n >> 6) & 63), 0x80 | (n & 63)];
}

function residual(x, order) {
  const n = x.length, r = new Int32Array(n);
  for (let i = order; i < n; i++) {
    switch (order) {
      case 0: r[i] = x[i]; break;
      case 1: r[i] = x[i] - x[i - 1]; break;
      case 2: r[i] = x[i] - 2 * x[i - 1] + x[i - 2]; break;
      case 3: r[i] = x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3]; break;
      default: r[i] = x[i] - 4 * x[i - 1] + 6 * x[i - 2] - 4 * x[i - 3] + x[i - 4];
    }
  }
  return r;
}
const fold = (v) => (v >= 0 ? v * 2 : -v * 2 - 1);
function riceCost(u, a, b, k) { let bits = 0; for (let i = a; i < b; i++) bits += (u[i] >>> k) + 1 + k; return bits; }
function bestK(u, a, b) {
  let sum = 0; for (let i = a; i < b; i++) sum += u[i];
  const mean = sum / Math.max(1, b - a), k0 = Math.max(0, Math.min(14, Math.floor(Math.log2(mean + 1))));
  let best = k0, bc = Infinity;
  for (let k = Math.max(0, k0 - 1); k <= Math.min(14, k0 + 1); k++) { const c = riceCost(u, a, b, k); if (c < bc) { bc = c; best = k; } }
  return [best, bc];
}

function writeSubframe(bw, x) {
  const n = x.length;
  let bestO = 0, bestS = Infinity, bestR = null;
  for (let o = 0; o <= 4 && o < n; o++) {
    const r = residual(x, o); let s = 0;
    for (let i = o; i < n; i++) s += r[i] < 0 ? -r[i] : r[i];
    if (s < bestS) { bestS = s; bestO = o; bestR = r; }
  }
  const o = bestO, r = bestR;
  // порядок разбиения: максимально 4, при условии делимости
  let po = 0; while (po < 4 && n % (1 << (po + 1)) === 0 && (n >> (po + 1)) > o + 8) po++;
  const u = new Uint32Array(n);
  for (let i = o; i < n; i++) u[i] = fold(r[i]);
  const parts = 1 << po, per = n >> po;
  const ks = [];
  for (let p = 0; p < parts; p++) ks.push(bestK(u, p === 0 ? o : p * per, (p + 1) * per)[0]);
  bw.write(0, 1); bw.write(0b001000 | o, 6); bw.write(0, 1);        // заголовок: fixed, порядок o
  for (let i = 0; i < o; i++) bw.signed(x[i], 16);                     // разгонные отсчёты
  bw.write(0, 2); bw.write(po, 4);                                     // метод Райса (4 бита), порядок разбиения
  for (let p = 0; p < parts; p++) {
    const k = ks[p]; bw.write(k, 4);
    for (let i = p === 0 ? o : p * per; i < (p + 1) * per; i++) {
      const v = u[i]; bw.unary(v >>> k); if (k) bw.write(v & ((1 << k) - 1), k);
    }
  }
}

/* buf: AudioBuffer-подобный (getChannelData, numberOfChannels, length, sampleRate). Возвращает Blob. */
export async function encodeFlac(buf, onProgress, token) {
  const nCh = Math.min(2, buf.numberOfChannels), len = buf.length, sr = buf.sampleRate, BS = 4096;
  const pcm = [];
  for (let c = 0; c < nCh; c++) {
    const d = buf.getChannelData(c), q = new Int32Array(len);
    for (let i = 0; i < len; i++) { const v = Math.max(-1, Math.min(1, d[i])); q[i] = Math.round(v < 0 ? v * 32768 : v * 32767); }
    pcm.push(q);
  }
  const head = new Bits();
  for (const ch of 'fLaC') head.write(ch.charCodeAt(0), 8);
  head.write(1, 1); head.write(0, 7); head.write(34, 24);
  head.write(Math.min(BS, len), 16); head.write(Math.min(BS, len), 16); head.write(0, 24); head.write(0, 24);
  head.write(sr, 20); head.write(nCh - 1, 3); head.write(15, 5);
  head.write(Math.floor(len / 4294967296), 4); head.write(len >>> 0, 32);
  for (let i = 0; i < 16; i++) head.write(0, 8);                        // MD5 не указан
  const parts = [head.bytes().slice()];
  const frames = Math.ceil(len / BS);
  for (let f = 0; f < frames; f++) {
    if (token && token.cancelled) return null;
    const s = f * BS, n = Math.min(BS, len - s), last = n !== BS;
    const bw = new Bits();
    const hdr = [0xFF, 0xF8, ((last ? 7 : 12) << 4) | 0, ((nCh - 1) << 4) | (4 << 1)];
    hdr.push(...utf8Frame(f));
    if (last) hdr.push(((n - 1) >> 8) & 255, (n - 1) & 255);
    hdr.push(crc8(hdr));
    for (const b of hdr) bw.write(b, 8);
    for (let c = 0; c < nCh; c++) writeSubframe(bw, pcm[c].subarray(s, s + n));
    bw.align();
    const body = bw.bytes(), out = new Uint8Array(body.length + 2);
    out.set(body); const cc = crc16(body); out[body.length] = cc >> 8; out[body.length + 1] = cc & 255;
    parts.push(out);
    if (f % 40 === 0) { onProgress && onProgress(f / frames); await new Promise((r) => setTimeout(r)); }
  }
  return new Blob(parts, { type: 'audio/flac' });
}
