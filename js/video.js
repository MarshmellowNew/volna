/* Видеоредактор: дорожка видео, дорожки звука, текст, резка, скорость, цвет, кадр, запись голоса, экспорт ролика. */
import { $, fmtBytes, debounce } from './util.js';
import { t as tt } from './i18n.js';
import { ic, renderBar, openSheet as openSheet0, closeSheet, button, seg, toast, busy, promptDlg, toggleRow } from './ui.js';
import * as F from './imgfx.js';
import { scaleSlider } from './scaleui.js';
import { encodeWav, normalizeBuffer } from './engine.js';
import * as FX from './fx.js';
import { denoise } from './denoise.js';

const openSheet = (t, build, onClose) => openSheet0(t, build, onClose, { clear: true });
const icK = (n) => ic(n).replace(/#i-(\w+)/, '#i-$1-k');
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ASP = { '9:16': [9, 16], '16:9': [16, 9], '1:1': [1, 1], '4:5': [4, 5] };
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const dimsFor = (asp, short) => { const [a, b] = ASP[asp] || ASP['16:9'], k = short / Math.min(a, b); return [even(a * k), even(b * k)]; };
const COLORS = ['#ffffff', '#000000', '#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2'];
const GR = { temp: 'linear-gradient(90deg,#3a7bd5,#8a8a8a,#f5b83d)', tint: 'linear-gradient(90deg,#3fbf6f,#8a8a8a,#d94fb5)', sat: 'linear-gradient(90deg,#777,#e0527a,#f5a623,#7ed321,#2d9cdb)', exp: 'linear-gradient(90deg,#000,#fff)', bw: 'linear-gradient(90deg,#1a1a1a,#ddd)' };
const RAINBOW = 'linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)';
const RULER = 22, VH = 62, ROWH = 46, PILL = 24, MAXA = 4, OVH = 34;
const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

export function createVideo(api) {
  const host = $('video');
  let p = null, hist = [], hi = -1;
  const media = new Map();                 // ассет → {el, type, dur, w, h, url, gain, strip}
  const abuf = new Map();                  // ассет → {buf, peaks}  (звук для дорожек)
  let lay = [], total = 0, T = 0, pps = 60, playing = false, wall0 = 0, tp0 = 0, curIdx = -1, raf = 0;
  let selClip = null, selAud = null, selTxt = null, selOv = null, exporting = null, seekBusy = false, seekWant = null, progLeft = -1;
  let ac = null, master = null, expDest = null, anodes = [], rec = null;
  const pv = document.createElement('canvas');

  /* ---------- проект, история, сохранение ---------- */
  const cdur = (c) => (c.end - c.start) / c.speed;
  const adur = (a) => (a.end - a.start) / a.rate;
  const odur = (o) => o.end - o.start;
  const okey = (o) => o.asset + '#o' + o.id;
  const ovAt = (t) => p.over.filter((o) => t >= o.at && t < o.at + odur(o));
  const TXK = ['dissolve', 'slide', 'wipe', 'zoom'];
  function relayout() {
    let t = 0, prevD = 0; lay = p.clips.map((c, i) => {
      const ov = i > 0 && c.tx ? Math.min(c.tx.d, prevD * 0.6, cdur(c) * 0.6) : 0, t0 = Math.max(0, t - ov), d = cdur(c), o = { c, t0, t1: t0 + d, ov }; t = o.t1; prevD = d; return o;
    });
    total = t;
  }
  const mediaOf = (c) => media.get(c.tx && media.has(c.asset + '@' + c.id) ? c.asset + '@' + c.id : c.asset);
  /* Клипы, видимые в момент t: один или два (внутри перехода). */
  function clipsAt(t) {
    const h = clipAt(t); if (!h) return [];
    if (h.ov > 0 && t < h.t0 + h.ov && h.i > 0) { const a = lay[h.i - 1]; return [{ ...a, i: h.i - 1 }, h]; }
    return [h];
  }
  async function ensureDual(c) { if (c.tx && c.type !== 'image' && !media.has(c.asset + '@' + c.id)) { try { await loadMedia(c.asset, c.asset + '@' + c.id); } catch (e) {} } }
  const clipAt = (t) => { for (let i = lay.length - 1; i >= 0; i--) if (t >= lay[i].t0 - 1e-6) return { ...lay[i], i }; return null; };
  const snap = () => JSON.stringify({ clips: p.clips, texts: p.texts, over: p.over, audio: p.audio, atracks: p.atracks, amute: p.amute, vmute: p.vmute, aspect: p.aspect });
  const save = debounce(async () => {
    if (!p) return; p.updated = Date.now();
    if (!p.thumbLock) try { const t = document.createElement('canvas'), s = 240 / Math.max(pv.width, pv.height); t.width = Math.round(pv.width * s); t.height = Math.round(pv.height * s); t.getContext('2d').drawImage(pv, 0, 0, t.width, t.height); p.thumb = t.toDataURL('image/jpeg', 0.7); } catch (e) {}
    p.dur = total;
    try { await api.DB.putProject(JSON.parse(JSON.stringify(p))); } catch (e) {}
  }, 600);
  function commit() {
    const s = snap(); if (hi >= 0 && hist[hi] === s) { save(); return; }
    hist = hist.slice(0, hi + 1); hist.push(s); if (hist.length > 80) hist.shift(); hi = hist.length - 1; changed(); updBtns();
  }
  function restore(i) {
    hi = i; Object.assign(p, JSON.parse(hist[i]));
    if (!p.clips.find((c) => c.id === selClip)) selClip = null; if (!p.audio.find((a) => a.id === selAud)) selAud = null; if (!p.texts.find((x) => x.id === selTxt)) selTxt = null; if (!p.over.find((x) => x.id === selOv)) selOv = null;
    changed(); updBtns();
  }
  function changed() { relayout(); T = clamp(T, 0, total); renderTl(); buildBar(); resizeCv(); if (playing) { frame(); restartAudio(); } else showAt(T); save(); timeLabel(); }
  function updBtns() { if ($('vUndo')) { $('vUndo').disabled = hi <= 0; $('vRedo').disabled = hi >= hist.length - 1; } }
  const noSel = () => { selClip = selAud = selTxt = selOv = null; };

  /* ---------- медиа ---------- */
  async function loadMedia(aid, key = aid) {
    if (media.has(key)) return media.get(key);
    const a = await api.DB.getAsset(aid); if (!a) throw new Error('нет файла');
    const url = URL.createObjectURL(a.data), type = (a.type || '').startsWith('image') ? 'image' : 'video';
    const m = { type, url, name: a.name }; media.set(key, m);
    if (type === 'image') { const im = new Image(); im.src = url; await im.decode(); m.el = im; m.w = im.naturalWidth; m.h = im.naturalHeight; m.dur = 3; return m; }
    const el = document.createElement('video'); el.preload = 'auto'; el.playsInline = true; el.src = url; el.setAttribute('playsinline', ''); m.el = el;
    await new Promise((res, rej) => { el.onloadedmetadata = res; el.onerror = () => rej(new Error('формат')); setTimeout(res, 8000); });
    if (!isFinite(el.duration)) { el.currentTime = 1e101; await new Promise((r) => { el.ontimeupdate = () => { el.ontimeupdate = null; r(); }; setTimeout(r, 1500); }); el.currentTime = 0; }
    m.dur = el.duration || 0; m.w = el.videoWidth || 0; m.h = el.videoHeight || 0;
    return m;
  }
  function audio() {
    if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.connect(ac.destination); expDest = ac.createMediaStreamDestination(); }
    return ac;
  }
  /* Декодирует звук файла для дорожки: из аудиофайла или из видео. null — если звука нет. */
  async function loadAudio(aid) {
    if (abuf.has(aid)) return abuf.get(aid);
    try {
      const a = await api.DB.getAsset(aid); if (!a) return null; audio();
      const buf = await ac.decodeAudioData(await a.data.arrayBuffer());
      const per = 100, n = Math.max(1, Math.ceil(buf.duration * per)), pk = new Float32Array(n), ch = [...Array(buf.numberOfChannels).keys()].map((i) => buf.getChannelData(i)), win = Math.max(1, Math.floor(buf.sampleRate / per));
      for (let i = 0; i < n; i++) { let mx = 0; for (const d of ch) for (let k = i * win, e = Math.min(d.length, k + win); k < e; k += 4) { const v = Math.abs(d[k]); if (v > mx) mx = v; } pk[i] = mx; }
      let top = 0; for (let i = 0; i < n; i++) if (pk[i] > top) top = pk[i]; const k = 1 / Math.max(top, 0.05); for (let i = 0; i < n; i++) pk[i] = Math.min(1, Math.sqrt(pk[i] * k));
      const o = { buf, peaks: pk, per }; abuf.set(aid, o); return o;
    } catch (e) { return null; }
  }
  function wire(m) {
    if (m.gain || !m.el || m.type === 'image') return; audio();
    try { const s = ac.createMediaElementSource(m.el); m.gain = ac.createGain(); s.connect(m.gain); m.gain.connect(master); m.gain.connect(expDest); } catch (e) { m.gain = null; }
  }
  const setGain = (m, v) => { if (m.gain) m.gain.gain.value = v; else if (m.el) m.el.volume = clamp(v, 0, 1); };
  async function makeStrip(aid) {
    const m = media.get(aid); if (!m || m.strip) return;
    if (m.type === 'image') { m.strip = { url: m.url, n: 1, step: 1, img: true }; renderTl(); return; }
    m.strip = { pending: true };
    const tv = document.createElement('video'); tv.muted = true; tv.preload = 'auto'; tv.playsInline = true; tv.src = m.url;
    try {
      await new Promise((r) => { tv.onloadeddata = r; setTimeout(r, 6000); });
      const N = Math.min(60, Math.max(4, Math.ceil(m.dur))), step = m.dur / N, th = 56, tw = clamp(Math.round(th * (m.w || 16) / (m.h || 9)), 30, 100);
      const c = document.createElement('canvas'); c.width = N * tw; c.height = th; const x = c.getContext('2d');
      for (let i = 0; i < N; i++) {
        tv.currentTime = Math.min(m.dur - 0.05, (i + 0.5) * step);
        await new Promise((r) => { const to = setTimeout(r, 1500); tv.onseeked = () => { clearTimeout(to); r(); }; });
        try { x.drawImage(tv, i * tw, 0, tw, th); } catch (e) {}
        if (i % 8 === 7) { m.strip = { url: c.toDataURL('image/jpeg', 0.6), n: N, step, partial: true }; renderTl(); }
      }
      m.strip = { url: c.toDataURL('image/jpeg', 0.7), n: N, step };
    } catch (e) { m.strip = { n: 0 }; }
    tv.removeAttribute('src'); tv.load(); renderTl();
  }

  /* ---------- создание и открытие ---------- */
  const newClip = (aid, m) => ({ id: api.uid('c'), asset: aid, name: m.name, type: m.type, start: 0, end: m.dur, speed: 1, vol: 1, mute: false, fi: 0, fo: 0, P: F.defaults(), filter: 'none', fk: 1, fit: 'fill', zoom: 1, px: 0, py: 0, rot: 0, fh: false, fv: false });
  const kindOf = (f) => ((f.type || '').startsWith('image') ? 'image' : (f.type || '').startsWith('audio') || /\.(mp3|m4a|aac|wav|ogg|flac|opus)$/i.test(f.name) ? 'audio' : 'video');
  function freeRow(at, d, skip) {
    for (let r = 0; r < p.atracks; r++) if (!p.audio.some((a) => a !== skip && a.tr === r && a.at < at + d - 1e-6 && a.at + adur(a) > at + 1e-6)) return r;
    if (p.atracks < MAXA) { p.atracks++; return p.atracks - 1; } return 0;
  }
  async function addAudioFile(f) {
    const aid = api.uid('s'); await api.DB.putAsset({ id: aid, name: f.name.replace(/\.[^.]+$/, ''), type: f.type || 'audio/mpeg', data: f });
    const ab = await loadAudio(aid); if (!ab) { toast('Не удалось прочитать звук'); return null; }
    p.assets[aid] = { name: f.name, size: f.size };
    const d = ab.buf.duration, a = { id: api.uid('a'), asset: aid, name: f.name.replace(/\.[^.]+$/, ''), tr: 0, at: T, start: 0, end: d, rate: 1, vol: 1, fi: 0, fo: 0, mute: false };
    a.tr = freeRow(a.at, d, a); p.audio.push(a); return a;
  }
  async function addFiles(files, first) {
    busy('Добавляю…');
    try {
      let last = null;
      for (const f of files) {
        if (kindOf(f) === 'audio') { const a = await addAudioFile(f); if (a) { noSel(); selAud = a.id; } continue; }
        const aid = api.uid('s'); await api.DB.putAsset({ id: aid, name: f.name.replace(/\.[^.]+$/, ''), type: f.type || 'video/mp4', data: f });
        const m = await loadMedia(aid); if (!m.dur) { toast('Не удалось прочитать файл'); continue; }
        p.assets[aid] = { name: m.name, dur: m.dur, size: f.size };
        const c = newClip(aid, m);
        if (!p.clips.length && m.w && m.h) p.aspect = m.w >= m.h * 1.2 ? '16:9' : m.h >= m.w * 1.2 ? '9:16' : '1:1';
        const at = selClip ? p.clips.findIndex((x) => x.id === selClip) + 1 : p.clips.length;
        p.clips.splice(at || p.clips.length, 0, c); noSel(); selClip = c.id; last = c;
        makeStrip(aid);
      }
      commit();
      if (last) { const h = lay.find((l) => l.c === last); if (h) { T = h.t0; setScroll(); showAt(T); } }
    } catch (e) { console.error(e); toast('Не удалось добавить файл'); } finally { busy(false); }
  }
  async function create(files) {
    const id = api.uid('p'), name = tt('Видео') + ' ' + new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const np = { id, kind: 'video', name, created: Date.now(), updated: Date.now(), aspect: '16:9', clips: [], texts: [], over: [], audio: [], atracks: 1, amute: [], vmute: false, assets: {} };
    begin(np); await addFiles(files, true);
  }
  async function open(pr) {
    busy('Открываю видео…');
    try {
      if (pr.music) {                                    // старый формат: одна музыкальная дорожка → клип звука
        pr.audio = pr.audio || []; pr.audio.push({ id: api.uid('a'), asset: pr.music.asset, name: pr.music.name, tr: 0, at: pr.music.start || 0, start: 0, end: 0, rate: 1, vol: pr.music.vol, fi: 0, fo: pr.music.fo || 0, mute: false, fix: true }); delete pr.music;
      }
      begin(pr);
      for (const c of pr.clips) { await loadMedia(c.asset); makeStrip(c.asset); await ensureDual(c); }
      for (const a of pr.audio) { const ab = await loadAudio(a.asset); if (a.fix && ab) { a.end = ab.buf.duration; delete a.fix; } }
      changed();
    } catch (e) { console.error(e); toast('Не удалось открыть видео'); } finally { busy(false); }
  }
  function begin(pr) {
    p = pr; p.texts = p.texts || []; p.clips = p.clips || []; p.audio = p.audio || []; p.over = p.over || []; p.atracks = Math.max(1, p.atracks || 1); p.amute = p.amute || []; noSel(); T = 0; playing = false; curIdx = -1;
    hist = [snap()]; hi = 0;
    host.classList.add('on'); document.body.classList.add('vm');
    shell(); relayout(); renderTl(); buildBar(); resizeCv(); frame(); updBtns(); timeLabel();
  }
  function close() {
    if (!p) return; pause(); stopRec(true); save.flush();
    for (const m of media.values()) { try { m.el && m.el.pause && m.el.pause(); URL.revokeObjectURL(m.url); } catch (e) {} }
    media.clear(); abuf.clear(); ac = null; host.classList.remove('on', 'big'); document.body.classList.remove('vm'); host.innerHTML = ''; p = null;
  }

  /* ---------- кадр ---------- */
  const neutral = (c) => c.filter === 'none' && JSON.stringify(c.P) === JSON.stringify(F.defaults());
  function drawText(x, W, H, tx) {
    const fs = tx.size * H; x.font = `${tx.bold ? 700 : 500} ${fs}px -apple-system,"SF Pro Display","Segoe UI",Roboto,Helvetica,Arial,sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
    const lines = tx.text.split('\n'), lh = fs * 1.2, w = Math.max(...lines.map((s) => x.measureText(s).width)), h = lh * lines.length, cx = tx.x / 100 * W, cy = tx.y / 100 * H;
    if (tx.bg) { x.fillStyle = tx.color === '#000000' ? 'rgba(255,255,255,.85)' : 'rgba(0,0,0,.6)'; x.beginPath(); const bx = cx - w / 2 - fs * 0.35, by = cy - h / 2 - fs * 0.2, bw = w + fs * 0.7, bh = h + fs * 0.4; x.roundRect ? x.roundRect(bx, by, bw, bh, fs * 0.3) : x.rect(bx, by, bw, bh); x.fill(); }
    x.fillStyle = tx.color; if (!tx.bg) { x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = fs * 0.12; }
    lines.forEach((s, i) => x.fillText(s, cx, cy - h / 2 + lh * (i + 0.5))); x.shadowBlur = 0; x.shadowColor = 'transparent';
  }
  function drawClip(x, W, H, c, t0, t) {
    const m = mediaOf(c);
    if (m && m.el && (m.type === 'image' || m.el.readyState >= 2)) {
      const w0 = m.type === 'image' ? m.w : m.el.videoWidth, h0 = m.type === 'image' ? m.h : m.el.videoHeight, rot = c.rot || 0, swp = rot % 180 !== 0;
      if (w0 && h0) {
        const sw = swp ? h0 : w0, sh = swp ? w0 : h0, base = c.fit === 'fit' ? Math.min(W / sw, H / sh) : Math.max(W / sw, H / sh), s = base * c.zoom;
        x.save(); x.translate(W / 2 + c.px / 100 * W / 2, H / 2 + c.py / 100 * H / 2); x.scale(c.fh ? -1 : 1, c.fv ? -1 : 1); x.rotate(rot * Math.PI / 180);
        x.drawImage(m.el, -w0 * s / 2, -h0 * s / 2, w0 * s, h0 * s); x.restore();
      }
      if (!neutral(c)) { const id = x.getImageData(0, 0, W, H); F.process(id.data, W, H, F.withFilter(c.P, c.filter, c.fk)); x.putImageData(id, 0, 0); }
      const loc = t - t0, d = cdur(c); let a = 1;
      if (c.fi > 0 && loc < c.fi) a = loc / c.fi; if (c.fo > 0 && d - loc < c.fo) a = Math.min(a, (d - loc) / c.fo);
      if (a < 1) { x.fillStyle = (c.fcol === 'w' ? 'rgba(255,255,255,' : 'rgba(0,0,0,') + (1 - clamp(a)) + ')'; x.fillRect(0, 0, W, H); }
    }
  }
  const tmpCv = [document.createElement('canvas'), document.createElement('canvas')];
  function drawTo(cv, t) {
    const W = cv.width, H = cv.height, x = cv.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    const hs = clipsAt(t);
    if (hs.length === 1) drawClip(x, W, H, hs[0].c, hs[0].t0, t);
    else if (hs.length === 2) {
      const [A, B] = hs, k = clamp((t - B.t0) / Math.max(1e-6, B.ov)), e = k * k * (3 - 2 * k), kind = B.c.tx.k, cs = tmpCv.map((c) => { if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } const g = c.getContext('2d'); g.globalAlpha = 1; g.clearRect(0, 0, W, H); g.fillStyle = '#000'; g.fillRect(0, 0, W, H); return g; });
      drawClip(cs[0], W, H, A.c, A.t0, t); drawClip(cs[1], W, H, B.c, B.t0, t);
      if (kind === 'slide') { x.drawImage(tmpCv[0], -W * e, 0); x.drawImage(tmpCv[1], W * (1 - e), 0); }
      else if (kind === 'wipe') { x.drawImage(tmpCv[0], 0, 0); x.save(); x.beginPath(); x.rect(0, 0, W * e, H); x.clip(); x.drawImage(tmpCv[1], 0, 0); x.restore(); x.fillStyle = 'rgba(255,255,255,.55)'; x.fillRect(W * e - 2, 0, 4, H); }
      else if (kind === 'zoom') { const z = 1 + 0.6 * e; x.globalAlpha = 1 - e; x.save(); x.translate(W / 2, H / 2); x.scale(z, z); x.drawImage(tmpCv[0], -W / 2, -H / 2); x.restore(); x.globalAlpha = e; const z2 = 1.35 - 0.35 * e; x.save(); x.translate(W / 2, H / 2); x.scale(z2, z2); x.drawImage(tmpCv[1], -W / 2, -H / 2); x.restore(); x.globalAlpha = 1; }
      else { x.drawImage(tmpCv[0], 0, 0); x.globalAlpha = e; x.drawImage(tmpCv[1], 0, 0); x.globalAlpha = 1; }
    }
    for (const o of ovAt(t)) {
      const m = media.get(okey(o)); if (!m || !m.el || (m.type !== 'image' && m.el.readyState < 2)) continue;
      const w0 = m.type === 'image' ? m.w : m.el.videoWidth, h0 = m.type === 'image' ? m.h : m.el.videoHeight; if (!w0 || !h0) continue;
      const dw = o.w / 100 * W, dh = dw * h0 / w0, cx = o.x / 100 * W, cy = o.y / 100 * H;
      x.save(); x.globalAlpha = clamp(o.op / 100);
      if (o.rnd) { x.beginPath(); x.roundRect ? x.roundRect(cx - dw / 2, cy - dh / 2, dw, dh, Math.min(dw, dh) * 0.12) : x.rect(cx - dw / 2, cy - dh / 2, dw, dh); x.clip(); }
      x.drawImage(m.el, cx - dw / 2, cy - dh / 2, dw, dh); x.restore();
    }
    for (const tx of p.texts) if (t >= tx.t0 && t < tx.t0 + tx.dur) drawText(x, W, H, tx);
  }
  function frame() {
    if (!p) return;
    if (exporting) { drawTo(exporting.cv, T); pv.getContext('2d').drawImage(exporting.cv, 0, 0, pv.width, pv.height); }
    else drawTo(pv, T);
  }
  function resizeCv() {
    if (!p) return; const [w, h] = dimsFor(p.aspect, 360); if (pv.width !== w || pv.height !== h) { pv.width = w; pv.height = h; }
    const box = $('vStage'); if (!box) return; const r = box.getBoundingClientRect(), k = Math.min((r.width - 16) / w, (r.height - 10) / h);
    if (k > 0) { pv.style.width = Math.floor(w * k) + 'px'; pv.style.height = Math.floor(h * k) + 'px'; }
    frame();
  }

  /* ---------- воспроизведение ---------- */
  const srcTime = (h, t) => h.c.start + (t - h.t0) * h.c.speed;
  function stopAllMedia() { for (const m of media.values()) if (m.el && m.el.pause && !m.el.paused) try { m.el.pause(); } catch (e) {} }
  function stopAudio() { anodes.forEach((n) => { try { n.stop(); n.disconnect(); } catch (e) {} }); anodes = []; }
  /* Звуковые дорожки: клипы запускаются точно по часам WebAudio, громкость и затухания — огибающей. */
  function scheduleAudio(from, when) {
    stopAudio(); audio();
    for (const a of p.audio) {
      if (a.mute || p.amute[a.tr]) continue; const ab = abuf.get(a.asset); if (!ab) continue;
      const d = adur(a), t0 = a.at, t1 = a.at + d; if (t1 <= from + 1e-3 || t0 >= total) continue;
      const st = Math.max(t0, from), skip = (st - t0) * a.rate, w = when + (st - from), s = ac.createBufferSource(), g = ac.createGain();
      s.buffer = ab.buf; s.playbackRate.value = a.rate;
      const v = a.vol, inV = a.fi > 0 && st < t0 + a.fi ? v * clamp((st - t0) / a.fi) : v;
      g.gain.setValueAtTime(inV, w);
      if (a.fi > 0 && st < t0 + a.fi) g.gain.linearRampToValueAtTime(v, when + (t0 + a.fi - from));
      if (a.fo > 0) { const fs = Math.max(st, t1 - a.fo); g.gain.setValueAtTime(fs === st ? inV : v, when + (fs - from)); g.gain.linearRampToValueAtTime(0, when + (t1 - from)); }
      let last = g;
      if (a.env && a.env.length) {
        const ge = ac.createGain(), rel = st - t0; ge.gain.setValueAtTime(envAt(a, rel), w);
        for (const [et, eg] of a.env) if (et > rel) ge.gain.linearRampToValueAtTime(eg, when + (t0 + et - from));
        g.connect(ge); last = ge;
      }
      s.connect(g); last.connect(master); last.connect(expDest);
      try { s.start(w, a.start + skip, Math.max(0.01, (a.end - a.start) - skip)); anodes.push(s); } catch (e) {}
    }
  }
  function restartAudio() { if (playing) { const now = ac.currentTime; scheduleAudio(T, now + 0.03); tp0 = T; wall0 = performance.now() + 30; } }
  function fadeVol(h, t) {
    const loc = t - h.t0, d = cdur(h.c); let a = 1; if (h.c.fi > 0 && loc < h.c.fi) a = loc / h.c.fi; if (h.c.fo > 0 && d - loc < h.c.fo) a = Math.min(a, (d - loc) / h.c.fo);
    if (h.ov > 0 && loc < h.ov) a = Math.min(a, clamp(loc / h.ov));                    // вход в переход
    const nx = lay[h.i + 1]; if (nx && nx.ov > 0 && t > nx.t0) a = Math.min(a, clamp(1 - (t - nx.t0) / nx.ov)); // выход
    return clamp(a);
  }
  function sync(t) {
    const hs = clipsAt(t), keep = new Set();
    for (const h of hs) {
      const m = mediaOf(h.c); if (!m) continue; keep.add(m);
      if (m.type === 'video') {
        wire(m); const want = srcTime(h, t);
        if (m.el.playbackRate !== h.c.speed) m.el.playbackRate = h.c.speed;
        if (!m.el.seeking && (m.el.paused || Math.abs(m.el.currentTime - want) > 0.35)) m.el.currentTime = want;
        if (m.el.paused && !m.el.ended) { const pr = m.el.play(); if (pr && pr.catch) pr.catch(() => {}); }
      }
      setGain(m, h.c.mute || p.vmute ? 0 : h.c.vol * fadeVol(h, t));
    }
    for (const l of lay) { const m = mediaOf(l.c); if (m && m.type === 'video' && !keep.has(m) && !m.el.paused) m.el.pause(); }
    if (hs.length) {                                       // заранее подготовить следующий клип
      const nx = lay[hs[hs.length - 1].i + 1];
      if (nx && nx.t0 - t < 1.2) { const nm = mediaOf(nx.c); if (nm && nm.type === 'video' && !keep.has(nm) && nm.prep !== nx.c.id) { nm.prep = nx.c.id; if (!nm.el.seeking) nm.el.currentTime = nx.c.start; } }
    }
    const act = ovAt(t);
    for (const o of p.over) {
      const m = media.get(okey(o)); if (!m || m.type !== 'video') continue;
      if (act.includes(o)) {
        wire(m); setGain(m, o.mute ? 0 : o.vol); const want = o.start + (t - o.at);
        if (Math.abs(m.el.currentTime - want) > 0.35 && !m.el.seeking) m.el.currentTime = want;
        if (m.el.paused) { const pr = m.el.play(); if (pr && pr.catch) pr.catch(() => {}); }
      } else if (!m.el.paused) m.el.pause();
    }
  }
  function unlock() {
    for (const m of media.values()) if (m.el && !m.unlocked && m.type !== 'image') { m.unlocked = true; const el = m.el, was = el.muted; el.muted = true; const pr = el.play(); if (pr && pr.then) pr.then(() => { el.pause(); el.muted = was; }).catch(() => { el.muted = was; }); }
  }
  function play() {
    if (playing || !p || !p.clips.length) return;
    audio(); if (ac.state !== 'running') ac.resume(); unlock();
    if (T >= total - 0.05) T = 0;
    scheduleAudio(T, ac.currentTime + 0.05);
    playing = true; wall0 = performance.now() + 50; tp0 = T; curIdx = -1; for (const m of media.values()) m.prep = null;
    $('vPlay').innerHTML = icK('pause'); loop();
  }
  function pause() {
    stopAudio();
    if (!playing && !exporting) { stopAllMedia(); return; }
    playing = false; stopAllMedia(); cancelAnimationFrame(raf); if ($('vPlay')) $('vPlay').innerHTML = icK('play');
  }
  function loop() {
    if (!playing) return;
    const t = Math.max(tp0, tp0 + (performance.now() - wall0) / 1000);
    if (t >= total) { T = total; playing = false; stopAllMedia(); stopAudio(); frame(); setScroll(); timeLabel(); if ($('vPlay')) $('vPlay').innerHTML = icK('play'); if (exporting) finishExport(); return; }
    T = t; sync(t); frame(); setScroll(); timeLabel(); raf = requestAnimationFrame(loop);
  }
  const seekEl = (el, t) => new Promise((r) => { if (Math.abs(el.currentTime - t) < 0.02 && el.readyState >= 2) return r(); const to = setTimeout(r, 600); el.onseeked = () => { clearTimeout(to); el.onseeked = null; r(); }; el.currentTime = t; });
  async function seekAll(w) {
    const jobs = [];
    for (const h of clipsAt(w)) { const m = mediaOf(h.c); if (m && m.type === 'video') jobs.push(seekEl(m.el, srcTime(h, w))); }
    for (const o of ovAt(w)) { const mo = media.get(okey(o)); if (mo && mo.type === 'video') jobs.push(seekEl(mo.el, o.start + (w - o.at))); }
    await Promise.all(jobs);
  }
  function showAt(t) {
    T = clamp(t, 0, total); timeLabel(); seekWant = T; if (seekBusy) return;
    (async () => { seekBusy = true; try { while (seekWant !== null && p) { const w = seekWant; seekWant = null; await seekAll(w); frame(); } } finally { seekBusy = false; } })();
  }

  /* ---------- таймлайн ---------- */
  const tlEl = () => $('vTl');
  const padW = () => (tlEl() ? tlEl().clientWidth / 2 : 160);
  function setScroll() { const el = tlEl(); if (!el) return; progLeft = Math.round(T * pps); el.scrollLeft = progLeft; }
  const fmtT = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return m + ':' + (s % 60).toFixed(1).padStart(4, '0'); };
  function timeLabel() { const el = $('vTime'); if (el) el.innerHTML = `${fmtT(T)} <span>/ ${fmtT(total)}</span>`; drawMap(); }
  function drawMap() {
    const cv = $('vMap'); if (!cv || !p) return; const W = cv.width = cv.clientWidth * 2, H = cv.height = 56, x = cv.getContext('2d'), tt0 = Math.max(total, 0.1); x.clearRect(0, 0, W, H);
    const bar = (t0, d, y, h, col) => { x.fillStyle = col; x.beginPath(); x.roundRect ? x.roundRect(t0 / tt0 * W, y, Math.max(3, d / tt0 * W), h, 3) : x.rect(t0 / tt0 * W, y, Math.max(3, d / tt0 * W), h); x.fill(); };
    lay.forEach((l) => bar(l.t0, l.t1 - l.t0, 8, 18, 'rgba(255,255,255,.55)'));
    p.over.forEach((o) => bar(o.at, odur(o), 28, 5, 'rgba(255,255,255,.35)'));
    p.audio.forEach((a) => bar(a.at, adur(a), 35, 5, 'rgba(255,255,255,.25)'));
    p.texts.forEach((q) => bar(q.t0, q.dur, 42, 5, 'rgba(255,255,255,.2)'));
    const half = (tlEl() ? tlEl().clientWidth / 2 : 160) / pps; x.strokeStyle = 'rgba(255,255,255,.7)'; x.lineWidth = 2; x.strokeRect((T - half) / tt0 * W, 3, Math.max(8, 2 * half / tt0 * W), H - 6);
    x.fillStyle = '#fff'; x.fillRect(T / tt0 * W - 1.5, 0, 3, H);
  }
  /* Вертикальная раскладка: линейка, видео, строки текста, дорожки звука. */
  function geom() {
    const items = [...p.texts].sort((a, b) => a.t0 - b.t0), ends = [], lane = new Map();
    for (const x of items) { let l = ends.findIndex((e) => e <= x.t0 + 1e-6); if (l < 0) { l = ends.length; ends.push(0); } ends[l] = x.t0 + x.dur; lane.set(x.id, l); }
    const yV = RULER + 4, yO = yV + VH + 4, hasO = p.over.length > 0, yT = yO + (hasO ? OVH + 6 : 2), nl = ends.length, yA = yT + nl * (PILL + 3) + (nl ? 4 : 0);
    return { yV, yO, yT, nl, yA, lane, height: yA + p.atracks * ROWH + 10, rowA: (i) => yA + i * ROWH };
  }
    function renderTl() {
    const el = tlEl(); if (!el || !p) return; const pad = padW(), left = el.scrollLeft, g = geom();
    const sp = el.querySelector('.vsp'); sp.style.width = Math.ceil(total * pps + pad * 2) + 'px'; sp.style.height = g.height + 'px'; sp.innerHTML = '';
    let step = STEPS.find((s) => s * pps >= 64) || 600;
    for (let t = 0; t <= total + step; t += step) {
      const d = document.createElement('div'); d.className = 'vtk'; d.style.left = (pad + t * pps) + 'px'; d.textContent = step < 1 ? t.toFixed(1) : Math.floor(t / 60) + ':' + String(Math.round(t % 60)).padStart(2, '0'); sp.appendChild(d);
    }
    for (let i = 0; i < p.atracks; i++) { const r = document.createElement('div'); r.className = 'arow'; r.style.top = g.rowA(i) + 'px'; sp.appendChild(r); }
    lay.forEach(({ c, t0 }) => {
      const d = document.createElement('div'); d.className = 'vc' + (c.id === selClip ? ' sel' : ''); d.style.left = (pad + t0 * pps) + 'px'; d.style.top = g.yV + 'px'; d.style.width = Math.max(24, cdur(c) * pps) + 'px';
      const m = media.get(c.asset), s = m && m.strip;
      if (s && s.url) {
        if (s.img) { d.style.backgroundImage = `url(${s.url})`; d.style.backgroundSize = 'cover'; }
        else { const tileW = s.step / c.speed * pps; d.style.backgroundImage = `url(${s.url})`; d.style.backgroundSize = `${s.n * tileW}px 100%`; d.style.backgroundPosition = `${-c.start / c.speed * pps}px 0`; }
      }
      if (c.tx && lay.find((q) => q.c === c).ov > 0) d.classList.add('tx');
      d.innerHTML = `<span class="vl">${c.speed !== 1 ? c.speed + '× · ' : ''}${cdur(c).toFixed(1)} ${tt('с')}</span>` + (c.mute || p.vmute ? `<i class="vmute">${ic('mute')}</i>` : '');
      d.onclick = () => { const was = selClip === c.id; noSel(); if (!was) selClip = c.id; renderTl(); buildBar(); };
      if (c.id === selClip) { d.appendChild(handle('l', c)); d.appendChild(handle('r', c)); }
      sp.appendChild(d);
    });
    p.over.forEach((o) => {
      const d = document.createElement('div'), sel = selOv === o.id, m = media.get(okey(o)), w = Math.max(24, odur(o) * pps); d.className = 'vp ovl' + (sel ? ' sel' : '');
      d.style.left = (pad + o.at * pps) + 'px'; d.style.top = g.yO + 'px'; d.style.width = w + 'px';
      const s = m && m.strip;
      if (s && s.url) { if (s.img) { d.style.backgroundImage = `url(${s.url})`; d.style.backgroundSize = 'cover'; } else { const tw = s.step * pps; d.style.backgroundImage = `url(${s.url})`; d.style.backgroundSize = `${s.n * tw}px 100%`; d.style.backgroundPosition = `${-o.start * pps}px 0`; } }
      d.innerHTML = `<span class="al">${esc(o.name || '')}</span>`;
      d.onclick = () => { if (d._m) return; const was = selOv === o.id; noSel(); if (!was) selOv = o.id; renderTl(); buildBar(); frame(); };
      if (sel) { dragItem(d, o, 'o'); d.appendChild(pillHandle('l', o, 'o')); d.appendChild(pillHandle('r', o, 'o')); }
      sp.appendChild(d);
    });
    p.texts.forEach((tx) => {
      const d = document.createElement('div'), sel = selTxt === tx.id; d.className = 'vp txt' + (sel ? ' sel' : ''); d.style.left = (pad + tx.t0 * pps) + 'px'; d.style.top = (g.yT + g.lane.get(tx.id) * (PILL + 3)) + 'px'; d.style.width = Math.max(30, tx.dur * pps) + 'px';
      d.innerHTML = `<span>${ic('text')}${esc(tx.text.replace(/\n/g, ' '))}</span>`;
      d.onclick = () => { if (d._m) return; const was = selTxt === tx.id; noSel(); if (!was) { selTxt = tx.id; pause(); showAt(clamp(tx.t0 + 0.05, 0, total)); setScroll(); } renderTl(); buildBar(); frame(); };
      if (sel) { dragItem(d, tx, 't'); d.appendChild(pillHandle('l', tx, 't')); d.appendChild(pillHandle('r', tx, 't')); }
      sp.appendChild(d);
    });
    p.audio.forEach((a) => {
      const d = document.createElement('div'), sel = selAud === a.id, w = Math.max(20, adur(a) * pps); d.className = 'vp aud' + (sel ? ' sel' : '') + (a.mute || p.amute[a.tr] ? ' off' : '');
      d.style.left = (pad + a.at * pps) + 'px'; d.style.top = g.rowA(a.tr) + 2 + 'px'; d.style.width = w + 'px';
      const ab = abuf.get(a.asset);
      if (ab) { const cv = document.createElement('canvas'); cv.width = Math.min(2400, Math.ceil(w)); cv.height = 36; cv.style.width = w + 'px'; drawWave(cv, ab, a); d.appendChild(cv); }
      const lb = document.createElement('span'); lb.className = 'al'; lb.textContent = a.name; d.appendChild(lb);
      d.onclick = () => { if (d._m) return; const was = selAud === a.id; noSel(); if (!was) selAud = a.id; renderTl(); buildBar(); };
      if (sel) { dragItem(d, a, 'a'); d.appendChild(pillHandle('l', a, 'a')); d.appendChild(pillHandle('r', a, 'a')); }
      sp.appendChild(d);
    });
    el.scrollLeft = left; headers(g);
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function drawWave(cv, ab, a) {
    const x = cv.getContext('2d'), W = cv.width, H = cv.height, per = ab.per; x.fillStyle = 'rgba(0,0,0,.78)';
    for (let i = 0; i < W; i++) {
      const s0 = a.start + (i / W) * (a.end - a.start), s1 = a.start + ((i + 1) / W) * (a.end - a.start);
      let mx = 0; for (let k = Math.floor(s0 * per), e = Math.min(ab.peaks.length, Math.max(k + 1, Math.ceil(s1 * per))); k < e; k++) if (ab.peaks[k] > mx) mx = ab.peaks[k];
      const h = Math.max(1, Math.min(1, mx) * (H - 2)); x.fillRect(i, (H - h) / 2, 1, h);
    }
  }
  function headers(g) {
    const hd = $('vHd'); if (!hd) return; hd.innerHTML = '';
    const mk = (top, h, icon, on, fn, label) => { const b = document.createElement('button'); b.className = 'hb' + (on ? '' : ' off'); b.style.top = top + 'px'; b.style.height = h + 'px'; b.innerHTML = ic(icon); b.setAttribute('aria-label', tt(label)); b.onclick = fn; hd.appendChild(b); };
    mk(g.yV, VH, p.vmute ? 'mute' : 'vol', !p.vmute, () => { p.vmute = !p.vmute; commit(); }, 'Звук видео');
    for (let i = 0; i < p.atracks; i++) mk(g.rowA(i), ROWH - 4, p.amute[i] ? 'mute' : 'vol', !p.amute[i], () => { p.amute[i] = !p.amute[i]; commit(); }, 'Дорожка звука');
    hd.style.transform = `translateY(${-(tlEl().scrollTop)}px)`;
  }
  function handle(side, c) {
    const h = document.createElement('div'); h.className = 'vh ' + side; let x0 = 0, s0 = 0, e0 = 0, on = false;
    h.onclick = (e) => e.stopPropagation();
    h.onpointerdown = (e) => { e.stopPropagation(); h.setPointerCapture(e.pointerId); x0 = e.clientX; s0 = c.start; e0 = c.end; on = true; pause(); };
    h.onpointermove = (e) => {
      if (!on) return; const m = media.get(c.asset), dt = (e.clientX - x0) / pps * c.speed, minL = 0.2 * c.speed, lim = m.type === 'image' ? 60 : m.dur;
      if (side === 'l' && m.type !== 'image') c.start = clamp(s0 + dt, 0, e0 - minL); else if (side === 'r' || m.type === 'image') c.end = clamp(e0 + (side === 'l' ? -dt : dt), c.start + minL, lim);
      relayout(); renderTl(); timeLabel();
    };
    h.onpointerup = h.onpointercancel = () => { if (on) { on = false; commit(); } };
    return h;
  }
  /* Магнит: края клипов, курсор и ноль. */
  function snapT(v, d, self) {
    const pts = [0, T, total]; lay.forEach((l) => pts.push(l.t0, l.t1)); p.audio.forEach((a) => { if (a !== self) pts.push(a.at, a.at + adur(a)); }); p.texts.forEach((x) => { if (x !== self) pts.push(x.t0, x.t0 + x.dur); }); p.over.forEach((o) => { if (o !== self) pts.push(o.at, o.at + odur(o)); });
    const tol = 9 / pps; let best = null, bd = tol;
    for (const q of pts) { for (const [cand, off] of [[v, 0], [v + d, d]]) { const dd = Math.abs(cand - q); if (dd < bd) { bd = dd; best = q - off; } } }
    return best === null ? v : Math.max(0, best);
  }
  function dragItem(el, it, kind) {
    el.classList.add('mv');
    el.onpointerdown = (e) => {
      if (e.target.closest('.vh')) return; pause(); el.setPointerCapture(e.pointerId);
      const x0 = e.clientX, y0 = e.clientY, p0 = kind === 'a' || kind === 'o' ? it.at : it.t0, tr0 = it.tr, d = kind === 'a' ? adur(it) : kind === 'o' ? odur(it) : it.dur; let moved = false;
      el.onpointermove = (ev) => {
        const dx = ev.clientX - x0, dy = ev.clientY - y0; if (!moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return; moved = true;
        const v = snapT(Math.max(0, p0 + dx / pps), d, it); if (kind === 'a') { it.at = v; it.tr = clamp(tr0 + Math.round(dy / ROWH), 0, p.atracks - 1); el.style.top = geom().rowA(it.tr) + 2 + 'px'; } else if (kind === 'o') it.at = v; else it.t0 = v;
        el.style.left = (padW() + v * pps) + 'px';
      };
      el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; if (moved) { el._m = true; setTimeout(() => { el._m = false; }, 80); commit(); } };
    };
  }
  function pillHandle(side, it, kind) {
    const h = document.createElement('div'); h.className = 'vh ' + side; let x0 = 0, o = null, on = false;
    h.onclick = (e) => e.stopPropagation();
    h.onpointerdown = (e) => { e.stopPropagation(); h.setPointerCapture(e.pointerId); x0 = e.clientX; o = { ...it }; on = true; pause(); };
    h.onpointermove = (e) => {
      if (!on) return; const dt = (e.clientX - x0) / pps;
      if (kind === 'o') {
        const mo = media.get(okey(it)), lim = mo && mo.type === 'video' ? mo.dur : 600;
        if (side === 'l') { const ds = clamp(dt, -Math.min(o.start, o.at), o.end - o.start - 0.2); it.start = o.start + ds; it.at = o.at + ds; } else it.end = clamp(o.end + dt, o.start + 0.2, lim);
      } else if (kind === 't') { if (side === 'l') { const nt = clamp(o.t0 + dt, 0, o.t0 + o.dur - 0.3); it.t0 = nt; it.dur = o.t0 + o.dur - nt; } else it.dur = Math.max(0.3, o.dur + dt); }
      else {
        const ab = abuf.get(it.asset), lim = ab ? ab.buf.duration : o.end;
        if (side === 'l') { const ds = clamp(dt * o.rate, -o.start, o.end - o.start - 0.2 * o.rate), dd = Math.max(-o.at * o.rate, ds); it.start = o.start + dd; it.at = o.at + dd / o.rate; }
        else it.end = clamp(o.end + dt * o.rate, o.start + 0.2 * o.rate, lim);
      }
      renderTl();
    };
    h.onpointerup = h.onpointercancel = () => { if (on) { on = false; commit(); } };
    return h;
  }

  /* ---------- оболочка ---------- */
  function shell() {
    host.innerHTML = `
      <header class="phh"><button class="ib" id="vHome" aria-label="${tt('Главная')}">${ic('home')}</button><button class="pname" id="vName"></button>
        <button class="ib ex" id="vExp" aria-label="${tt('Экспорт')}">${ic('share').replace(/#i-(\w+)/, '#i-$1-k')}</button></header>
      <main id="vStage"><div class="vcv"></div></main>
      <div class="vtr"><div id="vTime"></div><button class="ib" id="vStart" aria-label="${tt('В начало')}">${ic('start')}</button><button class="play" id="vPlay" aria-label="${tt('Играть')}">${icK('play')}</button>
        <button class="ib" id="vBig" aria-label="${tt('Размер картинки')}">${ic('crop')}</button><button class="ib" id="vFit" aria-label="${tt('Вместить всё')}">${ic('range')}</button><button class="ib" id="vUndo" aria-label="${tt('Отменить')}">${ic('undo')}</button><button class="ib" id="vRedo" aria-label="${tt('Повторить')}">${ic('redo')}</button></div>
      <canvas id="vMap" aria-label="${tt('Обзор проекта')}"></canvas>
      <div id="vTlw"><section id="vTl"><div class="vsp"></div></section><i class="vph"></i><div id="vHd"></div></div>
      <nav id="vBar" aria-label="${tt('Инструменты')}"></nav>`;
    host.querySelector('.vcv').appendChild(pv);
    $('vName').textContent = p.name;
    $('vHome').onclick = () => { close(); api.goHome(); };
    $('vName').onclick = async () => { const v = await promptDlg('Название проекта', p.name); if (v) { p.name = v; $('vName').textContent = v; save(); } };
    $('vUndo').onclick = () => { if (hi > 0) { pause(); restore(hi - 1); } }; $('vRedo').onclick = () => { if (hi < hist.length - 1) { pause(); restore(hi + 1); } };
    $('vPlay').onclick = () => (playing ? pause() : play());
    $('vStart').onclick = () => { pause(); T = 0; setScroll(); showAt(0); };
    $('vFit').onclick = () => { pps = clamp((tlEl().clientWidth * 0.9) / Math.max(1, total), 6, 400); progLeft = -1; renderTl(); setScroll(); };
    $('vBig').onclick = () => { host.classList.toggle('big'); resizeCv(); renderTl(); };
    $('vExp').onclick = exportSheet;
    const mp = $('vMap'), mseek = (e) => { const r = mp.getBoundingClientRect(); pause(); T = clamp((e.clientX - r.left) / r.width, 0, 1) * total; setScroll(); showAt(T); };
    mp.onpointerdown = (e) => { mp.setPointerCapture(e.pointerId); mseek(e); mp.onpointermove = mseek; }; mp.onpointerup = () => { mp.onpointermove = null; };
    const tl = tlEl();
    tl.onscroll = () => { if (!p) return; $('vHd').style.transform = `translateY(${-tl.scrollTop}px)`; if (Math.abs(tl.scrollLeft - progLeft) < 2) return; if (playing) pause(); showAt(tl.scrollLeft / pps); };
    tl.onclick = (e) => { if (e.target === tl || e.target.classList.contains('vsp') || e.target.classList.contains('arow')) { noSel(); renderTl(); buildBar(); } };
    /* масштабирование двумя пальцами */
    let pd = 0, p0 = 60;
    const dist = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    tl.addEventListener('touchstart', (e) => { if (e.touches.length === 2) { pd = dist(e); p0 = pps; } }, { passive: true });
    tl.addEventListener('touchmove', (e) => { if (e.touches.length === 2 && pd) { e.preventDefault(); pps = clamp(p0 * dist(e) / pd, 6, 400); progLeft = -1; renderTl(); setScroll(); } }, { passive: false });
    tl.addEventListener('touchend', () => { pd = 0; });
    new ResizeObserver(() => { resizeCv(); renderTl(); }).observe($('vStage'));
    const ptrs = new Map();
    pv.onpointerdown = (e) => {
      pv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const tx = p.texts.find((q) => q.id === selTxt && T >= q.t0 && T < q.t0 + q.dur), ov = selO(), cl = sel(); let z0 = cl && cl.zoom, d0 = 0, moved = false;
      const dist = () => { const q = [...ptrs.values()]; return q.length > 1 ? Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]) : 0; };
      const mv = (ev) => {
        const prev = ptrs.get(ev.pointerId); if (!prev) return; const dx = ev.clientX - prev[0], dy = ev.clientY - prev[1]; ptrs.set(ev.pointerId, [ev.clientX, ev.clientY]); const r = pv.getBoundingClientRect(); moved = true;
        if (tx) { tx.x = clamp((ev.clientX - r.left) / r.width * 100, 0, 100); tx.y = clamp((ev.clientY - r.top) / r.height * 100, 0, 100); }
        else if (ov) { ov.x = clamp(ov.x + dx / r.width * 100, 0, 100); ov.y = clamp(ov.y + dy / r.height * 100, 0, 100); }
        else if (cl) {
          if (ptrs.size > 1) { const d = dist(); if (!d0) d0 = d; cl.zoom = clamp(z0 * d / d0, 1, 4); } else { cl.px = clamp(cl.px + dx / (r.width / 2) * 100, -100, 100); cl.py = clamp(cl.py + dy / (r.height / 2) * 100, -100, 100); }
        } else return;
        frame();
      };
      const up = (ev) => { ptrs.delete(ev.pointerId); if (!ptrs.size) { pv.removeEventListener('pointermove', mv); pv.removeEventListener('pointerup', up); pv.removeEventListener('pointercancel', up); if (moved && (tx || ov || cl)) commit(); } };
      pv.addEventListener('pointermove', mv); pv.addEventListener('pointerup', up); pv.addEventListener('pointercancel', up);
    };
  }
  function zoom(k) { pps = clamp(pps * k, 6, 400); progLeft = -1; renderTl(); setScroll(); }

  /* ---------- панель инструментов ---------- */
  const sel = () => p.clips.find((c) => c.id === selClip);
  const selA = () => p.audio.find((a) => a.id === selAud);
  const selT = () => p.texts.find((x) => x.id === selTxt);
  const selO = () => p.over.find((x) => x.id === selOv);
  function buildBar() {
    const bar = $('vBar'); if (!bar) return; const c = sel(), a = selA(), x = selT(), o = selO(), off = { icon: 'close', label: 'Снять выбор', fn: () => { noSel(); renderTl(); buildBar(); frame(); } };
    renderBar(bar, c ? [
      off, { icon: 'cut', label: 'Разрезать', fn: split }, { icon: 'note', label: 'Отделить звук', fn: detach }, { icon: 'speed', label: 'Скорость', fn: speedSheet }, { icon: 'vol', label: 'Звук', fn: soundSheet },
      { icon: 'sun', label: 'Цвет', fn: colorSheet }, { icon: 'crop', label: 'Кадр', fn: frameSheet }, { icon: 'xfade', label: 'Переход', fn: transSheet }, { icon: 'film', label: 'Стоп-кадр', fn: freeze }, { icon: 'dup', label: 'Дубль', fn: dup },
      { icon: 'back', label: 'Влево', fn: () => move(-1) }, { icon: 'fwd', label: 'Вправо', fn: () => move(1) }, { icon: 'trash', label: 'Удалить', fn: del },
    ] : a ? [
      off, { icon: 'cut', label: 'Разрезать', fn: splitAud }, { icon: 'vol', label: 'Звук', fn: audSheet }, { icon: 'env', label: 'Огибающая', fn: envSheet }, { icon: 'fx', label: 'Обработка', fn: procSheet },
      { icon: a.mute ? 'mute' : 'vol', label: a.mute ? 'Включить' : 'Заглушить', fn: () => { a.mute = !a.mute; commit(); } },
      { icon: 'dup', label: 'Дубль', fn: dupAud }, { icon: 'trash', label: 'Удалить', fn: delAud },
    ] : o ? [
      off, { icon: 'cut', label: 'Разрезать', fn: splitOv }, { icon: 'crop', label: 'Положение', fn: ovSheet }, { icon: 'dup', label: 'Дубль', fn: () => { const b = { ...o, id: api.uid('o'), at: o.at + odur(o) }; p.over.push(b); loadMedia(b.asset, okey(b)).then(() => { makeStrip(okey(b)); noSel(); selOv = b.id; commit(); }); } },
      { icon: 'trash', label: 'Удалить', fn: () => { p.over = p.over.filter((q) => q !== o); noSel(); commit(); } },
    ] : x ? [
      off, { icon: 'edit', label: 'Правка', fn: () => textSheet(x) }, { icon: 'dup', label: 'Дубль', fn: () => { const b = { ...x, id: api.uid('t'), t0: x.t0 + 0.3 }; p.texts.push(b); noSel(); selTxt = b.id; commit(); } },
      { icon: 'trash', label: 'Удалить', fn: () => { p.texts = p.texts.filter((q) => q !== x); noSel(); commit(); } },
    ] : [
      { icon: 'add', label: 'Видео и фото', fn: () => $('vidFile').click() }, { icon: 'cut', label: 'Разрезать', fn: split }, { icon: 'film', label: 'Слой', fn: () => $('ovFile').click() }, { icon: 'text', label: 'Текст', fn: addText }, { icon: 'list', label: 'Субтитры', fn: subSheet },
      { icon: 'note', label: 'Звук', fn: () => $('musFile').click() }, { icon: 'mic', label: 'Голос', fn: voiceSheet }, { icon: 'list', label: 'Дорожки', fn: tracksSheet }, { icon: 'crop', label: 'Формат', fn: formatSheet },
    ]);
  }
  function split() {
    pause(); const h = clipAt(T); if (!h) return; const c = h.c, loc = T - h.t0;
    if (loc < 0.15 || cdur(c) - loc < 0.15) { toast('Поставьте курсор внутри клипа'); return; }
    const b = JSON.parse(JSON.stringify(c)); b.id = api.uid('c'); const cut = c.start + loc * c.speed;
    b.start = cut; c.end = cut; b.fi = 0; c.fo = 0; b.tx = undefined; p.clips.splice(h.i + 1, 0, b); noSel(); selClip = b.id; commit(); toast('Клип разрезан');
  }
  function splitAud() {
    pause(); const a = selA(); if (!a) return; const loc = T - a.at;
    if (loc < 0.15 || adur(a) - loc < 0.15) { toast('Поставьте курсор внутри клипа'); return; }
    const b = { ...a, id: api.uid('a') }, cut = a.start + loc * a.rate; b.start = cut; b.at = T; a.end = cut; b.fi = 0; a.fo = 0; p.audio.push(b); noSel(); selAud = b.id; commit(); toast('Звук разрезан');
  }
  function dup() { const c = sel(); if (!c) return; const b = JSON.parse(JSON.stringify(c)); b.id = api.uid('c'); b.tx = undefined; p.clips.splice(p.clips.indexOf(c) + 1, 0, b); noSel(); selClip = b.id; commit(); }
  function dupAud() { const a = selA(); if (!a) return; const b = { ...a, id: api.uid('a'), at: a.at + adur(a) }; b.tr = freeRow(b.at, adur(b), b); p.audio.push(b); noSel(); selAud = b.id; commit(); }
  function move(d) { const c = sel(), i = p.clips.indexOf(c), j = i + d; if (!c || j < 0 || j >= p.clips.length) return; p.clips.splice(i, 1); p.clips.splice(j, 0, c); commit(); }
  function del() { const c = sel(); if (!c) return; p.clips = p.clips.filter((x) => x !== c); noSel(); commit(); toast('Клип удалён', 'Вернуть', () => { if (hi > 0) { pause(); restore(hi - 1); } }); }
  function delAud() { const a = selA(); if (!a) return; p.audio = p.audio.filter((x) => x !== a); noSel(); commit(); toast('Звук удалён', 'Вернуть', () => { if (hi > 0) { pause(); restore(hi - 1); } }); }
  /* Отделение звука от видео: звук становится клипом на дорожке, у видео звук выключается. */
  async function detach() {
    const c = sel(); if (!c) return; const m = media.get(c.asset);
    if (m.type !== 'video') { toast('У фото нет звука'); return; }
    busy('Отделяю звук…');
    try {
      const ab = await loadAudio(c.asset); if (!ab) { toast('В этом видео нет звука'); return; }
      const h = lay.find((l) => l.c === c), a = { id: api.uid('a'), asset: c.asset, name: c.name, tr: 0, at: h.t0, start: c.start, end: Math.min(c.end, ab.buf.duration), rate: c.speed, vol: c.vol, fi: c.fi, fo: c.fo, mute: false };
      a.tr = freeRow(a.at, adur(a), a); p.audio.push(a); c.mute = true; noSel(); selAud = a.id; commit(); toast('Звук вынесен на дорожку');
    } finally { busy(false); }
  }
  const S1 = (o) => scaleSlider({ ...o, onChange: o.onChange || (() => commit()) });
  const closeSheetSoft = () => closeSheet();

  function speedSheet() {
    const c = sel(); if (!c) return; const m = media.get(c.asset); if (m.type === 'image') { toast('У фото нет скорости'); return; }
    openSheet('Скорость', (b) => {
      const s = S1({ label: 'Скорость', min: 0.25, max: 4, step: 0.05, value: c.speed, center: 1, fmt: (v) => v.toFixed(2) + '×', onInput: (v) => { c.speed = v; relayout(); renderTl(); timeLabel(); } }); b.appendChild(s);
      b.appendChild(seg([[0.5, '0,5×'], [1, '1×'], [1.5, '1,5×'], [2, '2×'], [3, '3×']], null, (v) => { c.speed = v; s.set(v); relayout(); renderTl(); commit(); }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Звук ускоряется и замедляется вместе с видео, высота тона сохраняется.'); b.appendChild(n);
    });
  }
  function soundSheet() {
    const c = sel(); if (!c) return; const m = media.get(c.asset);
    openSheet('Звук и затухание', (b) => {
      if (m.type !== 'image') {
        b.appendChild(S1({ label: 'Громкость', min: 0, max: 200, step: 1, value: Math.round(c.vol * 100), center: 100, fmt: (v) => v + '%', onInput: (v) => { c.vol = v / 100; } }));
        b.appendChild(button(c.mute ? 'Включить звук клипа' : 'Выключить звук клипа', '', () => { c.mute = !c.mute; commit(); closeSheetSoft(); }));
      }
      b.appendChild(S1({ label: 'Плавное появление', min: 0, max: 3, step: 0.1, value: c.fi, center: 0, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => { c.fi = v; frame(); } }));
      b.appendChild(S1({ label: 'Плавное затухание', min: 0, max: 3, step: 0.1, value: c.fo, center: 0, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => { c.fo = v; } }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Появление и затухание действуют и на картинку (через чёрный), и на звук.'); b.appendChild(n);
    });
  }
  function audSheet() {
    const a = selA(); if (!a) return;
    openSheet('Звук дорожки', (b) => {
      b.appendChild(S1({ label: 'Громкость', min: 0, max: 200, step: 1, value: Math.round(a.vol * 100), center: 100, fmt: (v) => v + '%', onInput: (v) => { a.vol = v / 100; } }));
      b.appendChild(S1({ label: 'Плавное появление', min: 0, max: 5, step: 0.1, value: a.fi, center: 0, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => { a.fi = v; } }));
      b.appendChild(S1({ label: 'Плавное затухание', min: 0, max: 5, step: 0.1, value: a.fo, center: 0, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => { a.fo = v; } }));
      b.appendChild(S1({ label: 'Скорость', min: 0.5, max: 2, step: 0.05, value: a.rate, center: 1, fmt: (v) => v.toFixed(2) + '×', onInput: (v) => { const k = a.rate; a.rate = v; renderTl(); }, onChange: () => commit() }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('У звука на дорожке скорость меняет и высоту тона.'); b.appendChild(n);
    });
  }
  function tracksSheet() {
    openSheet('Дорожки', (b) => {
      const build = () => {
        b.innerHTML = '';
        b.appendChild(toggleRow('Звук видео', !p.vmute, (v) => { p.vmute = !v; commit(); }));
        for (let i = 0; i < p.atracks; i++) b.appendChild(toggleRow(tt('Дорожка') + ' ' + (i + 1), !p.amute[i], (v) => { p.amute[i] = !v; commit(); }));
        if (p.atracks < MAXA) b.appendChild(button('Добавить дорожку', '', () => { p.atracks++; commit(); build(); }));
        if (p.atracks > 1 && !p.audio.some((a) => a.tr === p.atracks - 1)) b.appendChild(button('Убрать пустую дорожку', '', () => { p.atracks--; p.amute.length = p.atracks; commit(); build(); }));
        const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Клипы звука можно перетаскивать по дорожкам: выберите клип и ведите пальцем.'); b.appendChild(n);
      };
      build();
    });
  }
  function colorSheet() {
    const c = sel(); if (!c) return; let tab = 'light';
    openSheet('Цвет клипа', (b) => {
      const body = document.createElement('div'), live = () => frame();
      const num = (key, label, min, max, grad) => S1({ label, min, max, step: 1, value: c.P[key], grad, onInput: (v) => { c.P[key] = v; live(); } });
      const build = () => {
        body.innerHTML = '';
        if (tab === 'light') body.append(
          S1({ label: 'Экспозиция', min: -3, max: 3, step: 0.05, value: c.P.exposure, grad: GR.exp, fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(2) + ' EV', onInput: (v) => { c.P.exposure = v; live(); } }),
          num('contrast', 'Контраст', -100, 100, GR.exp), num('highlights', 'Света', -100, 100, GR.exp), num('shadows', 'Тени', -100, 100, GR.exp), num('whites', 'Белые', -100, 100, GR.exp), num('blacks', 'Чёрные', -100, 100, GR.exp));
        else if (tab === 'color') {
          body.append(num('temp', 'Температура', -100, 100, GR.temp), num('tint', 'Оттенок', -100, 100, GR.tint), num('saturation', 'Насыщенность', -100, 100, GR.sat), num('vibrance', 'Сочность', -100, 100, GR.sat));
          const G = c.P.grade;
          body.append(S1({ label: 'Тени: цвет', min: 0, max: 360, value: G.sh, grad: RAINBOW, fmt: (v) => v + '°', onInput: (v) => { G.sh = v; live(); } }), S1({ label: 'Тени: сила', min: 0, max: 100, value: G.ss, grad: GR.bw, fmt: String, onInput: (v) => { G.ss = v; live(); } }),
            S1({ label: 'Света: цвет', min: 0, max: 360, value: G.hh, grad: RAINBOW, fmt: (v) => v + '°', onInput: (v) => { G.hh = v; live(); } }), S1({ label: 'Света: сила', min: 0, max: 100, value: G.hs, grad: GR.bw, fmt: String, onInput: (v) => { G.hs = v; live(); } }));
        } else if (tab === 'detail') body.append(num('clarity', 'Чёткость', -100, 100, GR.bw), num('vignette', 'Виньетка', -100, 100, GR.exp), S1({ label: 'Зерно', min: 0, max: 100, value: c.P.grain, grad: GR.bw, fmt: String, onInput: (v) => { c.P.grain = v; live(); } }));
        else {
          const strip = document.createElement('div'); strip.className = 'fstrip chips';
          for (const [id, name] of F.FILTERS) { const bt = document.createElement('button'); bt.className = 'chip' + (c.filter === id ? ' on' : ''); bt.textContent = tt(name); bt.onclick = () => { c.filter = id; c.fk = 1; commit(); build(); live(); }; strip.appendChild(bt); }
          body.append(strip, S1({ label: 'Сила фильтра', min: 0, max: 100, value: Math.round(c.fk * 100), center: 100, grad: GR.bw, fmt: (v) => v + '%', onInput: (v) => { c.fk = v / 100; live(); } }));
        }
        body.append(button('Сбросить цвет', 'sm', () => { c.P = F.defaults(); c.filter = 'none'; c.fk = 1; commit(); build(); live(); }), button('Применить ко всем клипам', 'sm', () => { for (const x of p.clips) { x.P = JSON.parse(JSON.stringify(c.P)); x.filter = c.filter; x.fk = c.fk; } commit(); toast('Цвет применён ко всем клипам'); }));
      };
      b.appendChild(seg([['light', 'Свет'], ['color', 'Цвет'], ['detail', 'Детали'], ['filters', 'Фильтры']], tab, (v) => { tab = v; build(); }));
      b.appendChild(body); build();
    });
  }
  function frameSheet() {
    const c = sel(); if (!c) return;
    openSheet('Кадр', (b) => {
      b.appendChild(seg([['fill', 'Заполнить'], ['fit', 'Вписать']], c.fit, (v) => { c.fit = v; commit(); frame(); }));
      b.appendChild(S1({ label: 'Масштаб', min: 100, max: 400, value: Math.round(c.zoom * 100), center: 100, fmt: (v) => v + '%', onInput: (v) => { c.zoom = v / 100; frame(); } }));
      b.appendChild(S1({ label: 'Сдвиг по горизонтали', min: -100, max: 100, value: c.px, onInput: (v) => { c.px = v; frame(); } }));
      b.appendChild(S1({ label: 'Сдвиг по вертикали', min: -100, max: 100, value: c.py, onInput: (v) => { c.py = v; frame(); } }));
      const r = document.createElement('div'); r.className = 'row2';
      r.append(button('Повернуть на 90°', '', () => { c.rot = ((c.rot || 0) + 90) % 360; commit(); frame(); }), button('Отразить', '', () => { c.fh = !c.fh; commit(); frame(); })); b.appendChild(r);
    });
  }
  function formatSheet() {
    openSheet('Формат ролика', (b) => {
      b.appendChild(seg([['9:16', '9:16'], ['16:9', '16:9'], ['1:1', '1:1'], ['4:5', '4:5']], p.aspect, (v) => { p.aspect = v; commit(); }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('9:16 — для сторис и коротких видео, 16:9 — обычный экран, 1:1 и 4:5 — для ленты.'); b.appendChild(n);
    });
  }

  /* ---------- текст ---------- */
  async function addText() {
    const v = await promptDlg('Текст', ''); if (!v) return;
    const tx = { id: api.uid('t'), text: v, x: 50, y: 50, size: 0.08, color: '#ffffff', bold: true, bg: false, t0: Math.min(T, Math.max(0, total - 0.5)), dur: Math.min(3, Math.max(0.5, total - T || 3)) };
    p.texts.push(tx); noSel(); selTxt = tx.id; commit(); textSheet(tx);
  }
  function textSheet(tx) {
    pause(); showAt(clamp(tx.t0 + 0.05, 0, total)); setScroll();
    openSheet('Текст', (b) => {
      b.appendChild(S1({ label: 'Размер', min: 2, max: 25, step: 0.5, value: tx.size * 100, center: 8, grad: GR.bw, fmt: (v) => String(v), onInput: (v) => { tx.size = v / 100; frame(); } }));
      const sw = document.createElement('div'); sw.className = 'swr';
      for (const col of COLORS) { const d = document.createElement('button'); d.className = 'dot' + (col === tx.color ? ' on' : ''); d.style.background = col; d.setAttribute('aria-label', col); d.onclick = () => { tx.color = col; sw.querySelectorAll('.dot').forEach((x) => x.classList.remove('on')); d.classList.add('on'); commit(); frame(); }; sw.appendChild(d); }
      b.appendChild(sw);
      b.appendChild(S1({ label: 'Позиция по горизонтали', min: 0, max: 100, value: Math.round(tx.x), center: 50, fmt: String, onInput: (v) => { tx.x = v; frame(); } }));
      b.appendChild(S1({ label: 'Позиция по вертикали', min: 0, max: 100, value: Math.round(tx.y), center: 50, fmt: String, onInput: (v) => { tx.y = v; frame(); } }));
      const r = document.createElement('div'); r.className = 'row2';
      r.append(button(tx.bold ? 'Жирный: вкл' : 'Жирный: выкл', '', () => { tx.bold = !tx.bold; commit(); frame(); closeSheetSoft(); }), button(tx.bg ? 'Подложка: вкл' : 'Подложка: выкл', '', () => { tx.bg = !tx.bg; commit(); frame(); closeSheetSoft(); })); b.appendChild(r);
      b.appendChild(button('Изменить текст', '', async () => { const v = await promptDlg('Текст', tx.text); if (v) { tx.text = v; commit(); frame(); } }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Время показа — тяните края плашки на таймлайне. Текст можно перетащить пальцем прямо на кадре.'); b.appendChild(n);
    });
  }


  /* ---------- слои «картинка в картинке» ---------- */
  async function addOverlay(files) {
    busy('Добавляю слой…');
    try {
      for (const f of files) {
        const kind = kindOf(f); if (kind === 'audio') continue;
        const aid = api.uid('s'); await api.DB.putAsset({ id: aid, name: f.name.replace(/\.[^.]+$/, ''), type: f.type || 'video/mp4', data: f });
        const o = { id: api.uid('o'), asset: aid, name: f.name.replace(/\.[^.]+$/, ''), at: T, start: 0, end: 3, x: 72, y: 24, w: 40, op: 100, vol: 0, mute: true, rnd: true };
        const m = await loadMedia(aid, okey(o)); if (!m.dur) continue; o.end = m.type === 'image' ? Math.min(5, Math.max(1, total - T || 3)) : m.dur; o.mute = m.type === 'image'; o.vol = m.type === 'video' ? 1 : 0; o.mute = false;
        p.assets[aid] = { name: o.name, size: f.size }; p.over.push(o); makeStrip(okey(o)); noSel(); selOv = o.id;
      }
      commit();
    } catch (e) { console.error(e); toast('Не удалось добавить слой'); } finally { busy(false); }
  }
  function splitOv() {
    pause(); const o = selO(); if (!o) return; const loc = T - o.at;
    if (loc < 0.15 || odur(o) - loc < 0.15) { toast('Поставьте курсор внутри клипа'); return; }
    const b = { ...o, id: api.uid('o') }, cut = o.start + loc; b.start = cut; b.at = T; o.end = cut;
    loadMedia(b.asset, okey(b)).then(() => { makeStrip(okey(b)); noSel(); selOv = b.id; commit(); toast('Слой разрезан'); });
  }
  function ovSheet() {
    const o = selO(); if (!o) return; const m = media.get(okey(o));
    openSheet('Положение слоя', (b) => {
      b.appendChild(S1({ label: 'Размер', min: 10, max: 100, value: Math.round(o.w), center: 40, fmt: (v) => v + '%', onInput: (v) => { o.w = v; frame(); } }));
      b.appendChild(S1({ label: 'Позиция по горизонтали', min: 0, max: 100, value: Math.round(o.x), center: 50, fmt: String, onInput: (v) => { o.x = v; frame(); } }));
      b.appendChild(S1({ label: 'Позиция по вертикали', min: 0, max: 100, value: Math.round(o.y), center: 50, fmt: String, onInput: (v) => { o.y = v; frame(); } }));
      b.appendChild(S1({ label: 'Прозрачность', min: 5, max: 100, value: o.op, center: 100, fmt: (v) => v + '%', onInput: (v) => { o.op = v; frame(); } }));
      if (m && m.type === 'video') b.appendChild(S1({ label: 'Громкость', min: 0, max: 200, value: Math.round(o.vol * 100), center: 100, fmt: (v) => v + '%', onInput: (v) => { o.vol = v / 100; } }));
      b.appendChild(button(o.rnd ? 'Скруглённые углы: вкл' : 'Скруглённые углы: выкл', '', () => { o.rnd = !o.rnd; commit(); frame(); closeSheetSoft(); }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Слой можно перетащить пальцем прямо на кадре.'); b.appendChild(n);
    });
  }

  /* ---------- стоп-кадр и переходы ---------- */
  async function freeze() {
    pause(); const h = clipAt(T); if (!h) return; const c = h.c, m = media.get(c.asset);
    if (m.type !== 'video') { toast('Стоп-кадр делается из видео'); return; }
    busy('Делаю стоп-кадр…');
    try {
      await seekEl(m.el, srcTime(h, T));
      const cv = document.createElement('canvas'); cv.width = m.el.videoWidth; cv.height = m.el.videoHeight; cv.getContext('2d').drawImage(m.el, 0, 0);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.92)), aid = api.uid('s');
      await api.DB.putAsset({ id: aid, name: tt('Кадр'), type: 'image/jpeg', data: blob });
      const mi = await loadMedia(aid); p.assets[aid] = { name: mi.name, size: blob.size };
      const fr = newClip(aid, mi); fr.end = 2; fr.name = tt('Стоп-кадр'); for (const k of ['P', 'filter', 'fk', 'fit', 'zoom', 'px', 'py', 'rot', 'fh', 'fv']) fr[k] = JSON.parse(JSON.stringify(c[k] === undefined ? null : c[k]));
      const loc = T - h.t0, i = p.clips.indexOf(c);
      if (loc < 0.15) p.clips.splice(i, 0, fr);
      else if (cdur(c) - loc < 0.15) p.clips.splice(i + 1, 0, fr);
      else { const b = JSON.parse(JSON.stringify(c)); b.id = api.uid('c'); b.tx = undefined; const cut = c.start + loc * c.speed; b.start = cut; c.end = cut; b.fi = 0; c.fo = 0; p.clips.splice(i + 1, 0, fr, b); }
      makeStrip(aid); noSel(); selClip = fr.id; commit(); toast('Стоп-кадр на 2 секунды');
    } catch (e) { console.error(e); toast('Не удалось сделать стоп-кадр'); } finally { busy(false); }
  }
  function transSheet() {
    const c = sel(); if (!c) return; const i = p.clips.indexOf(c), prev = p.clips[i - 1];
    openSheet('Переход перед клипом', (b) => {
      if (!prev) { const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Перед первым клипом доступно только появление из цвета.'); b.appendChild(n); }
      const cur = c.tx ? c.tx.k : c.fi > 0 ? (c.fcol === 'w' ? 'w' : 'b') : 'n';
      let dur = c.tx ? c.tx.d : c.fi > 0 ? c.fi * 2 : 0.8, kind = cur;
      const set = async (k, d) => {
        kind = k; const fade = k === 'b' || k === 'w';
        if (TXK.includes(k) && prev) { c.tx = { k, d }; c.fi = 0; prev.fo = 0; await ensureDual(c); }
        else { c.tx = undefined; const half = fade || k === 'n' ? (k === 'n' ? 0 : d / 2) : 0; c.fi = half; c.fcol = k === 'w' ? 'w' : 'b'; if (prev) { prev.fo = half; prev.fcol = c.fcol; } }
        commit();
      };
      const chips = document.createElement('div'); chips.className = 'fstrip chips';
      for (const [k, name] of [['n', 'Нет'], ['dissolve', 'Растворение'], ['slide', 'Сдвиг'], ['wipe', 'Шторка'], ['zoom', 'Наезд'], ['b', 'Через чёрный'], ['w', 'Вспышка']]) {
        if (!prev && TXK.includes(k)) continue;
        const bt = document.createElement('button'); bt.className = 'chip' + (k === kind ? ' on' : ''); bt.textContent = tt(name);
        bt.onclick = async () => { chips.querySelectorAll('.chip').forEach((x) => x.classList.remove('on')); bt.classList.add('on'); await set(k, dur); }; chips.appendChild(bt);
      }
      b.appendChild(chips);
      b.appendChild(S1({ label: 'Длительность', min: 0.2, max: 2, step: 0.1, value: dur, center: 0.8, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => { dur = v; }, onChange: (v) => { dur = v; if (kind !== 'n') set(kind, v); } }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Растворение, сдвиг, шторка и наезд накладывают клипы друг на друга, поэтому ролик становится короче на время перехода. «Через чёрный» и «Вспышка» длину не меняют.'); b.appendChild(n);
    });
  }

  /* ---------- субтитры списком ---------- */
  function subSheet() {
    openSheet('Субтитры', (b) => {
      const ta = document.createElement('textarea'); ta.className = 'ta'; ta.rows = 6; ta.placeholder = tt('Каждая строка — отдельный субтитр'); b.appendChild(ta);
      let per = 2.5;
      b.appendChild(S1({ label: 'Сколько секунд показывать строку', min: 1, max: 8, step: 0.5, value: per, center: 2.5, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => { per = v; }, onChange: (v) => { per = v; } }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Строки лягут подряд от места курсора. Потом каждую можно двигать и править на таймлайне.'); b.appendChild(n);
      b.appendChild(button('Добавить в видео', 'w', () => {
        const lines = ta.value.split('\n').map((s) => s.trim()).filter(Boolean); if (!lines.length) return;
        let t = T; for (const s of lines) { if (t >= total) break; p.texts.push({ id: api.uid('t'), text: s, x: 50, y: 86, size: 0.05, color: '#ffffff', bold: true, bg: true, t0: t, dur: Math.min(per, total - t) }); t += per; }
        commit(); closeSheet(); toast('Субтитры добавлены');
      }));
    });
  }

  /* ---------- обработка и огибающая звука ---------- */
  function procSheet() {
    const a = selA(); if (!a) return;
    openSheet('Обработка звука', (b) => {
      const run = (label, fn) => b.appendChild(button(label, '', async () => { closeSheet(); await procAudio(a, fn, label); }));
      run('Выровнять громкость', (chs, sr) => { const pk = Math.max(...chs.map((x) => { let m = 0; for (let i = 0; i < x.length; i++) { const q = Math.abs(x[i]); if (q > m) m = q; } return m; })); return FX.scale(chs, pk > 1e-5 ? FX.db2g(-1) / pk : 1); });
      run('Улучшить голос', (chs, sr) => FX.enhanceVoice(chs, sr));
      run('Убрать шум', (chs) => denoise(chs, 0.6));
      run('Реверс', (chs) => chs.map((x) => x.slice().reverse()));
      run('Эхо', (chs, sr) => FX.echo(chs, sr, { delay: 0.3, fb: 0.35, mix: 0.35 }));
      run('Реверберация', (chs, sr) => FX.reverb(chs, sr, { room: 0.6, damp: 0.4, wet: 0.3 }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Обработка создаёт новый звук из выбранного куска; исходный файл остаётся нетронутым, а действие можно отменить.'); b.appendChild(n);
    });
  }
  async function procAudio(a, fn, label) {
    const ab = abuf.get(a.asset); if (!ab) return; busy(tt(label) + '…');
    try {
      const buf = ab.buf, sr = buf.sampleRate, s0 = Math.floor(a.start * sr), s1 = Math.min(buf.length, Math.ceil(a.end * sr));
      let chs = [...Array(buf.numberOfChannels).keys()].map((i) => buf.getChannelData(i).slice(s0, s1));
      chs = await fn(chs, sr);
      const out = ac.createBuffer(chs.length, chs[0].length, sr); chs.forEach((d, i) => out.getChannelData(i).set(d));
      const aid = api.uid('s'); await api.DB.putAsset({ id: aid, name: a.name, type: 'audio/wav', data: encodeWav(out) }); p.assets[aid] = { name: a.name };
      const nb = await loadAudio(aid); if (!nb) throw new Error('decode');
      a.asset = aid; a.start = 0; a.end = nb.buf.duration; commit(); toast('Готово');
    } catch (e) { console.error(e); toast('Не удалось обработать звук'); } finally { busy(false); }
  }
  const envAt = (a, t) => { const e = a.env; if (!e || !e.length) return 1; if (t <= e[0][0]) return e[0][1]; for (let i = 1; i < e.length; i++) if (t <= e[i][0]) { const k = (t - e[i - 1][0]) / Math.max(1e-6, e[i][0] - e[i - 1][0]); return e[i - 1][1] + (e[i][1] - e[i - 1][1]) * k; } return e[e.length - 1][1]; };
  function envSheet() {
    const a = selA(); if (!a) return; const D = adur(a);
    openSheet('Громкость по времени', (b) => {
      const cv = document.createElement('canvas'); cv.style.cssText = 'width:100%;height:170px;display:block;background:rgba(0,0,0,.35);border-radius:12px;touch-action:none'; b.appendChild(cv);
      const ab = abuf.get(a.asset); let drag = -1, lastTap = 0;
      const draw = () => {
        const W = cv.width = cv.clientWidth * 2, H = cv.height = 340, x = cv.getContext('2d'); x.clearRect(0, 0, W, H);
        if (ab) { x.fillStyle = 'rgba(255,255,255,.14)'; for (let i = 0; i < W; i += 2) { const s = a.start + (i / W) * (a.end - a.start); const q = ab.peaks[Math.min(ab.peaks.length - 1, Math.floor(s * ab.per))] || 0; const h = q * H * 0.8; x.fillRect(i, (H - h) / 2, 1.5, h); } }
        x.strokeStyle = 'rgba(255,255,255,.25)'; x.setLineDash([6, 6]); x.beginPath(); x.moveTo(0, H / 2); x.lineTo(W, H / 2); x.stroke(); x.setLineDash([]);
        const pts = a.env && a.env.length ? a.env : [[0, 1], [D, 1]]; x.strokeStyle = '#fff'; x.lineWidth = 3; x.beginPath();
        pts.forEach(([t, g], i) => { const px = t / D * W, py = H - g / 2 * H; i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke();
        if (a.env) { x.fillStyle = '#fff'; a.env.forEach(([t, g]) => { x.beginPath(); x.arc(t / D * W, H - g / 2 * H, 11, 0, 7); x.fill(); }); }
      };
      const pos = (e) => { const r = cv.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1) * D, clamp(1 - (e.clientY - r.top) / r.height, 0, 1) * 2, r]; };
      cv.onpointerdown = (e) => {
        cv.setPointerCapture(e.pointerId); const [t, g, r] = pos(e); a.env = a.env || [];
        let k = a.env.findIndex(([pt, pg]) => Math.hypot((pt - t) / D * r.width, (pg - g) / 2 * r.height) < 22);
        if (k >= 0 && Date.now() - lastTap < 350) { a.env.splice(k, 1); if (!a.env.length) a.env = undefined; k = -1; }
        else if (k < 0) { a.env.push([t, g]); a.env.sort((p1, p2) => p1[0] - p2[0]); k = a.env.findIndex((q) => q[0] === t); }
        lastTap = Date.now(); drag = k; draw();
      };
      cv.onpointermove = (e) => { if (drag < 0 || !a.env) return; const [t, g] = pos(e); a.env[drag] = [t, Math.round(g * 20) / 20]; draw(); };
      cv.onpointerup = () => { if (drag >= 0) { drag = -1; if (a.env) a.env.sort((p1, p2) => p1[0] - p2[0]); commit(); } };
      draw();
      b.appendChild(button('Сбросить огибающую', '', () => { a.env = undefined; commit(); draw(); }));
      const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Нажмите на линию — появится точка, тяните её вверх и вниз. Двойное нажатие на точку удаляет её. Пунктир — исходная громкость.'); b.appendChild(n);
    });
  }

  /* ---------- обложка и кадр ---------- */
  function coverNow() {
    const t = document.createElement('canvas'), s = 240 / Math.max(pv.width, pv.height); t.width = Math.round(pv.width * s); t.height = Math.round(pv.height * s); drawTo(pv, T); t.getContext('2d').drawImage(pv, 0, 0, t.width, t.height);
    p.thumb = t.toDataURL('image/jpeg', 0.75); p.thumbLock = true; save();
  }
  async function frameToFile(q) {
    const [W, H] = dimsFor(p.aspect, q), cv = document.createElement('canvas'); cv.width = W; cv.height = H; await seekAll(T); drawTo(cv, T);
    return new Promise((r) => cv.toBlob(r, 'image/png'));
  }

  /* ---------- запись голоса ---------- */
  function stopRec(abort) { if (rec) { rec.abort = !!abort; try { rec.mr.stop(); } catch (e) {} rec.stream.getTracks().forEach((t) => t.stop()); clearInterval(rec.tm); } }
  function voiceSheet() {
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast('Запись голоса не поддерживается'); return; }
    pause();
    openSheet('Запись голоса', (b) => {
      const info = document.createElement('div'); info.className = 'note'; info.textContent = tt('Видео будет играть без звука колонок, а вы говорите. Запись ляжет на дорожку с места курсора. Лучше в наушниках.'); b.appendChild(info);
      const big = document.createElement('div'); big.className = 'vrec'; big.textContent = '0:00'; b.appendChild(big);
      const go = button('Начать запись', 'w', async () => {
        go.disabled = true;
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } }), mr = new MediaRecorder(stream), chunks = [], at = T, t00 = Date.now();
          rec = { mr, stream, abort: false, tm: setInterval(() => { big.textContent = fmtT((Date.now() - t00) / 1000); }, 200) };
          mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
          mr.onstop = async () => {
            const r = rec; rec = null; pause(); if (r.abort || !chunks.length) return;
            busy('Сохраняю запись…');
            try {
              const f = new File(chunks, 'Голос.' + (mr.mimeType.includes('mp4') ? 'm4a' : 'webm'), { type: mr.mimeType || 'audio/webm' }); const sv = T; T = at;
              const a = await addAudioFile(f); T = sv; if (a) { a.name = tt('Голос'); noSel(); selAud = a.id; commit(); }
            } finally { busy(false); }
          };
          mr.start(); play(); go.textContent = tt('Остановить запись'); go.disabled = false; go.onclick = () => { stopRec(false); closeSheet(); };
        } catch (e) { toast('Нет доступа к микрофону'); go.disabled = false; }
      });
      b.appendChild(go);
    }, () => { if (rec) stopRec(true); });
  }

  /* ---------- экспорт ---------- */
  function pickMime() {
    const c = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return window.MediaRecorder ? c.find((m) => MediaRecorder.isTypeSupported(m)) || '' : '';
  }
  const opt = { q: 720 };
  function exportSheet() {
    if (!p.clips.length) { toast('Добавьте видео или фото'); return; }
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('Этот браузер не умеет записывать видео'); return; }
    pause();
    openSheet('Экспорт ролика', (b) => {
      b.appendChild(seg([[480, '480p'], [720, '720p'], [1080, '1080p']], opt.q, (v) => { opt.q = v; upd(); }));
      const info = document.createElement('div'); info.className = 'note'; b.appendChild(info);
      const upd = () => { const [w, h] = dimsFor(p.aspect, opt.q); info.textContent = `${w}×${h} · ${tt('длительность')} ${fmtT(total)} · ${(pickMime().includes('mp4') ? 'MP4' : 'WebM')}. ${tt('Ролик записывается в реальном времени: не сворачивайте приложение до конца.')}`; };
      upd();
      const bar = document.createElement('div'); bar.className = 'pbar'; bar.innerHTML = '<i></i>'; bar.style.display = 'none'; b.appendChild(bar);
      const st = document.createElement('div'); st.className = 'note'; b.appendChild(st);
      const go = button('Записать ролик', 'w', async () => {
        go.disabled = true; bar.style.display = '';
        const blob = await runExport(opt.q, (f) => { bar.firstChild.style.width = Math.round(f * 100) + '%'; st.textContent = Math.round(f * 100) + '%'; });
        if (!blob) { st.textContent = tt('Запись отменена или не удалась'); go.disabled = false; return; }
        st.textContent = tt('Готово · ') + fmtBytes(blob.size); go.style.display = 'none';
        const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
        b.appendChild(button('Сохранить / Поделиться', 'w', () => api.saveBlob(blob, (p.name || 'Видео').replace(/[\\/:*?"<>|]+/g, '') + '.' + ext)));
      });
      const row = document.createElement('div'); row.className = 'row2';
      row.append(button('Кадр в PNG', 'sm', async () => api.saveBlob(await frameToFile(opt.q), (p.name || 'Кадр').replace(/[\\/:*?"<>|]+/g, '') + '.png')), button('Кадр — обложка проекта', 'sm', () => { coverNow(); toast('Обложка проекта обновлена'); })); b.appendChild(row);
      const cancel = button('Остановить', '', () => { if (exporting) { exporting.cancel = true; finishExport(); } }); b.appendChild(go); b.appendChild(cancel);
    });
  }
  let exportTimer = 0;
  async function runExport(q, onProg) {
    const mime = pickMime(), [W, H] = dimsFor(p.aspect, q), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    audio(); try { await ac.resume(); } catch (e) {} master.gain.value = 0;
    const stream = cv.captureStream(30); expDest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    const mr = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: { 480: 2.5e6, 720: 5e6, 1080: 9e6 }[q] || 5e6 });
    const chunks = []; mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((r) => { mr.onstop = r; });
    exporting = { rec: mr, cv, cancel: false, onProg }; T = 0;
    for (const m of media.values()) m.prep = null;
    const h0 = clipAt(0), m0 = h0 && mediaOf(h0.c); if (m0 && m0.type === 'video') { m0.el.currentTime = h0.c.start; await new Promise((r) => { const to = setTimeout(r, 800); m0.el.onseeked = () => { clearTimeout(to); r(); }; }); }
    exportTimer = setInterval(() => { if (exporting && exporting.onProg) exporting.onProg(clamp(T / Math.max(0.1, total))); }, 250);
    mr.start(500); play();
    await stopped; clearInterval(exportTimer);
    const cancelled = exporting.cancel; exporting = null; master.gain.value = 1; pause(); T = 0; setScroll(); frame();
    if (cancelled || !chunks.length) return null;
    return new Blob(chunks, { type: (mime || 'video/webm').split(';')[0] });
  }
  function finishExport() { if (exporting && exporting.rec.state !== 'inactive') { playing = false; stopAllMedia(); stopAudio(); setTimeout(() => { try { exporting.rec.stop(); } catch (e) {} }, 300); } }

  return { create, open, close, addOverlay, addFiles: (f) => (p ? addFiles(f) : create(f)), isOpen: () => !!p };
}
