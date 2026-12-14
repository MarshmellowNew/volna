/* Звуковой движок: воспроизведение, офлайн-рендер, пики волны, кодеки. */
import { total, dur, rate, envAt, interp } from './model.js';
import { measure } from './loudness.js';
export { measure };

let ac = null, master = null, analyser = null, mbuf = null;
const pl = { playing: false, p0: 0, t0: 0, nodes: [] };

export function ctx() {
  if (!ac) {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (er) {} // iOS: звук даже при выключенном беззвучном режиме
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain();
    analyser = ac.createAnalyser();
    analyser.fftSize = 1024;
    mbuf = new Float32Array(analyser.fftSize);
    master.connect(analyser);
    analyser.connect(ac.destination);
  }
  return ac;
}
export async function resume() {
  const a = ctx();
  if (a.state !== 'running') { try { await a.resume(); } catch (e) {} }
}
export function decode(ab) {
  const a = ctx();
  return new Promise((res, rej) => {
    const p = a.decodeAudioData(ab, res, rej);
    if (p && p.catch) p.catch(() => {});
  });
}

/* Пики: максимум модуля на блок из 256 сэмплов. */
export function makePeaks(buf) {
  const SZ = 256, n = Math.ceil(buf.length / SZ), a = new Float32Array(n);
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < n; i++) {
      let m = a[i];
      const e = Math.min(buf.length, (i + 1) * SZ);
      for (let j = i * SZ; j < e; j++) { const v = d[j] < 0 ? -d[j] : d[j]; if (v > m) m = v; }
      a[i] = m;
    }
  }
  return { amp: a, bps: buf.sampleRate / SZ };
}

export function level() {
  if (!analyser) return 0;
  analyser.getFloatTimeDomainData(mbuf);
  let m = 0;
  for (let i = 0; i < mbuf.length; i++) { const v = mbuf[i] < 0 ? -mbuf[i] : mbuf[i]; if (v > m) m = v; }
  return m;
}

/* Расписание всех клипов: мьют, соло, громкость дорожки и клипа, нарастание и затухание. */
export function schedule(ac2, dest, p, sources, from, when, metro = false) {
  const solo = p.tracks.some((t) => t.solo);
  const tmap = new Map(p.tracks.map((t) => [t.id, t]));
  const list = [], buses = new Map();
  const busFor = (tr) => {
    if (buses.has(tr.id)) return buses.get(tr.id);
    const chain = [], q = tr.eq;
    if (tr.env && tr.env.length) {
      const ga = ac2.createGain(), pts = tr.env;
      ga.gain.setValueAtTime(interp(pts, from), when);
      for (const pt of pts) if (pt[0] > from) ga.gain.linearRampToValueAtTime(pt[1], when + (pt[0] - from));
      chain.push(ga);
    }
    if (q && (q[0] || q[1] || q[2])) {
      const mk = (type, f, g) => { const n = ac2.createBiquadFilter(); n.type = type; n.frequency.value = f; n.gain.value = g; return n; };
      const b = mk('peaking', 1000, q[1]); b.Q.value = 0.9;
      chain.push(mk('lowshelf', 120, q[0]), b, mk('highshelf', 6000, q[2]));
    }
    if (tr.comp > 0) {
      const k = ac2.createDynamicsCompressor();
      k.threshold.value = -12 - 24 * tr.comp; k.knee.value = 12; k.ratio.value = 2 + 10 * tr.comp; k.attack.value = 0.01; k.release.value = 0.2;
      chain.push(k);
    }
    if (tr.pan && ac2.createStereoPanner) { const pn = ac2.createStereoPanner(); pn.pan.value = tr.pan; chain.push(pn); }
    chain.push(dest);
    for (let k = 0; k < chain.length - 1; k++) chain[k].connect(chain[k + 1]);
    buses.set(tr.id, chain[0]);
    return chain[0];
  };
  for (const c of p.clips) {
    const tr = tmap.get(c.tr);
    if (!tr || (solo ? !tr.solo : tr.mute)) continue;
    const s = sources.get(c.src);
    if (!s) continue;
    const d = dur(c), t0 = c.at, t1 = c.at + d;
    if (t1 <= from + 1e-4) continue;
    const o0 = Math.max(0, from - t0), at = when + Math.max(0, t0 - from), lv = c.gain * tr.vol;
    const r = rate(c);
    const src = ac2.createBufferSource();
    src.buffer = s.buffer;
    src.playbackRate.value = r;
    const g = ac2.createGain();
    const fi = Math.max(0.004, Math.min(c.fi, d / 2)), fo = Math.max(0.004, Math.min(c.fo, d / 2));
    const gv = (o) => lv * Math.min(1, o / fi, (d - o) / fo) * envAt(c, c.start + o * r);
    const bp = new Set([fi, d - fo, d]);
    if (c.env) for (const q of c.env) { const o = (q[0] - c.start) / r; if (o > 0 && o < d) bp.add(o); }
    g.gain.setValueAtTime(gv(o0), at);
    for (const o of [...bp].sort((x, y) => x - y)) if (o > o0 + 1e-6 && o <= d) g.gain.linearRampToValueAtTime(gv(o), at + (o - o0));
    src.connect(g).connect(busFor(tr));
    src.start(at, c.start + o0 * r, (d - o0) * r);
    src.stop(at + (d - o0) + 0.01);
    list.push(src);
  }
  if (metro && p.grid && p.grid.metro && p.grid.bpm > 0) {
    const beat = 60 / p.grid.bpm, off = p.grid.off || 0, nb = p.grid.beats || 4, end = total(p) + beat;
    let k = Math.ceil((from - off) / beat - 1e-6), n = 0;
    for (; off + k * beat < end && n < 3000; k++, n++) {
      const tt = off + k * beat;
      if (tt < from - 1e-6) continue;
      const o = ac2.createOscillator(), g = ac2.createGain(), st = when + tt - from, acc = ((k % nb) + nb) % nb === 0;
      o.frequency.value = acc ? 1600 : 1000;
      g.gain.setValueAtTime(acc ? 0.5 : 0.3, st); g.gain.exponentialRampToValueAtTime(0.001, st + 0.05);
      o.connect(g).connect(dest); o.start(st); o.stop(st + 0.06);
      list.push(o);
    }
  }
  return list;
}

export const isPlaying = () => pl.playing;
export const position = () => pl.p0 + Math.max(0, ctx().currentTime - pl.t0);
function stopNodes() { pl.nodes.forEach((n) => { try { n.stop(); n.disconnect(); } catch (e) {} }); pl.nodes = []; }
export function play(p, sources, from) {
  stopNodes();
  const a = ctx();
  pl.p0 = from;
  pl.t0 = a.currentTime + 0.06;
  pl.nodes = schedule(a, master, p, sources, from, pl.t0, true);
  pl.playing = true;
}
export function stop() { stopNodes(); pl.playing = false; }

/* ---------- экспорт ---------- */
export async function renderMix(p, sources, sr, from = 0, to = null) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const len = Math.max(1, Math.ceil(((to == null ? total(p) : to) - from) * sr));
  const off = new OAC(2, len, sr);
  const dest = off.destination;
  schedule(off, dest, p, sources, from, 0);
  return off.startRendering();
}
/* Если микс выше 0 дБ — равномерно уменьшаем, чтобы не было клиппинга. Возвращает коэффициент. */
export function guardPeaks(buf, ceil = 0.98) {
  let pk = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const v = d[i] < 0 ? -d[i] : d[i]; if (v > pk) pk = v; } }
  if (pk <= ceil) return 1;
  const k = ceil / pk;
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; }
  return k;
}
export function scaleBuffer(buf, k) {
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; }
}
export function normalizeBuffer(buf, targetDb = -1) {
  let pk = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) { const v = d[i] < 0 ? -d[i] : d[i]; if (v > pk) pk = v; }
  }
  if (pk < 1e-5) return 1;
  const k = Math.pow(10, targetDb / 20) / pk;
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; }
  return k;
}
export function encodeWav(buf) {
  const nCh = buf.numberOfChannels, len = buf.length, sr = buf.sampleRate, bytes = 44 + len * nCh * 2;
  const ab = new ArrayBuffer(bytes), v = new DataView(ab);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, bytes - 8, true); w(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nCh, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * nCh * 2, true); v.setUint16(32, nCh * 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, len * nCh * 2, true);
  const chs = [];
  for (let c = 0; c < nCh; c++) chs.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < nCh; c++) {
    const x = Math.max(-1, Math.min(1, chs[c][i]));
    v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    o += 2;
  }
  return new Blob([ab], { type: 'audio/wav' });
}

/* MP3: lamejs ищется рядом с index.html (lame.min.js), затем на CDN. */
const LAME_SRC = ['lame.min.js', 'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js', 'https://unpkg.com/lamejs@1.2.1/lame.min.js'];
const loadScript = (src) => new Promise((res, rej) => {
  const s = document.createElement('script');
  s.src = src; s.onload = res;
  s.onerror = () => { s.remove(); rej(new Error('load ' + src)); };
  document.head.appendChild(s);
});
export async function loadLame() {
  if (window.lamejs && window.lamejs.Mp3Encoder) return;
  for (const src of LAME_SRC) {
    try { await loadScript(src); if (window.lamejs && window.lamejs.Mp3Encoder) return; } catch (e) {}
  }
  throw new Error('lame');
}
export async function encodeMp3(buf, kbps, onProgress, token) {
  const enc = new window.lamejs.Mp3Encoder(2, buf.sampleRate, kbps);
  const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  const n = L.length, BS = 1152, parts = [];
  const l = new Int16Array(BS), r = new Int16Array(BS);
  const cv = (x) => { x = x > 1 ? 1 : x < -1 ? -1 : x; return x < 0 ? x * 32768 : x * 32767; };
  for (let i = 0, k = 0; i < n; i += BS, k++) {
    if (token && token.cancelled) return null;
    const m = Math.min(BS, n - i);
    for (let j = 0; j < m; j++) { l[j] = cv(L[i + j]); r[j] = cv(R[i + j]); }
    const out = enc.encodeBuffer(l.subarray(0, m), r.subarray(0, m));
    if (out.length) parts.push(new Int8Array(out));
    if (k % 300 === 0) { onProgress && onProgress(i / n); await new Promise((res) => setTimeout(res)); }
  }
  const tail = enc.flush();
  if (tail.length) parts.push(new Int8Array(tail));
  return new Blob(parts, { type: 'audio/mpeg' });
}
