/* Редактор фото: обрезка и поворот, свет, цвет, кривые, HSL, детали, фильтры, текст, рисунок, скрытие областей. */
import { $, fmtBytes, debounce } from './util.js';
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
import { t as tt } from './i18n.js';
import { ic, renderBar, openSheet, button, seg, toast, busy, promptDlg } from './ui.js';
import * as F from './imgfx.js';
import { scaleSlider } from './scaleui.js';

const MAXSRC = 4096, PREVIEW = 1200;
const COLORS = ['#ffffff', '#000000', '#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2'];
const ASPECTS = [['free', 'Свободно', null], ['orig', 'Исходное', 'orig'], ['1:1', '1:1', 1], ['4:5', '4:5', 4 / 5], ['3:4', '3:4', 3 / 4], ['9:16', '9:16', 9 / 16], ['16:9', '16:9', 16 / 9]];
const TOOLS = [['crop', 'crop', 'Обрезка'], ['filters', 'filters', 'Фильтры'], ['light', 'sun', 'Свет'], ['color', 'drop', 'Цвет'], ['curves', 'curve', 'Кривые'], ['hsl', 'hsl', 'Оттенки'],
  ['detail', 'detail', 'Детали'], ['text', 'text', 'Текст'], ['sticker', 'spark', 'Наклейки'], ['draw', 'brush', 'Рисунок'], ['hide', 'eyeoff', 'Скрыть']];
const RAINBOW = 'linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)';
const GR = { temp: 'linear-gradient(90deg,#3a7bd5,#8a8a8a,#f5b83d)', tint: 'linear-gradient(90deg,#3fbf6f,#8a8a8a,#d94fb5)', sat: 'linear-gradient(90deg,#777,#e0527a,#f5a623,#7ed321,#2d9cdb)', exp: 'linear-gradient(90deg,#000,#fff)', bw: 'linear-gradient(90deg,#1a1a1a,#ddd)' };

const geoDefault = () => ({ rot: 0, angle: 0, fh: false, fv: false, rect: { x: 0, y: 0, w: 1, h: 1 }, aspect: 'free' });
const editDefault = () => ({ P: F.defaults(), filter: 'none', fk: 1, geo: geoDefault(), layers: [] });

export function createPhoto(api) {
  const host = $('photo');
  let st = null;            // состояние открытого проекта
  let hist = [], hi = -1;   // история правок
  let raf = 0, geoKey = '', geoCv = null, compare = false, tool = 'light', cropBox = null, hsb = 'red', chan = 'rgb';
  const cv = document.createElement('canvas'), ov = document.createElement('canvas');
  const bbox = new Map();

  /* ---------- сохранение ---------- */
  const save = debounce(async () => {
    if (!st) return;
    st.p.updated = Date.now();
    try {
      const t = document.createElement('canvas'), s = Math.min(1, 320 / Math.max(cv.width, cv.height));
      t.width = Math.max(1, Math.round(cv.width * s)); t.height = Math.max(1, Math.round(cv.height * s));
      t.getContext('2d').drawImage(cv, 0, 0, t.width, t.height);
      st.p.thumb = t.toDataURL('image/jpeg', 0.7);
    } catch (e) {}
    try { await api.DB.putProject(JSON.parse(JSON.stringify(st.p))); } catch (e) {}
  }, 500);
  const snap = () => JSON.stringify(st.p.edit);
  function commit() {
    const s = snap();
    if (hi >= 0 && hist[hi] === s) return;
    hist = hist.slice(0, hi + 1); hist.push(s); if (hist.length > 80) hist.shift(); hi = hist.length - 1;
    save(); updateBtns();
  }
  function restore(i) { hi = i; st.p.edit = JSON.parse(hist[i]); geoKey = ''; selLayer = null; build(); draw(); save(); updateBtns(); }
  const undo = () => { if (hi > 0) restore(hi - 1); };
  const redo = () => { if (hi < hist.length - 1) restore(hi + 1); };
  function updateBtns() { if (!st) return; $('phUndo').disabled = hi <= 0; $('phRedo').disabled = hi >= hist.length - 1; }

  /* ---------- загрузка ---------- */
  async function decodeBlob(blob) {
    let bmp;
    try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch (e) { bmp = await createImageBitmap(blob); }
    const k = Math.min(1, MAXSRC / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return c;
  }
  async function create(file) {
    busy('Открываю фото…');
    try {
      const src = await decodeBlob(file);
      const id = api.uid('p'), aid = api.uid('s'), name = (file.name || 'Фото').replace(/\.[^.]+$/, '') || 'Фото';
      await api.DB.putAsset({ id: aid, name, type: file.type || 'image/jpeg', data: file });
      const p = { id, kind: 'photo', name, created: Date.now(), updated: Date.now(), asset: aid, w: src.width, h: src.height, assets: { [aid]: { name, dur: 0, size: file.size } }, clips: [], tracks: [], markers: [], edit: editDefault() };
      await api.DB.putProject(p);
      start(p, src);
    } catch (e) { console.error(e); toast('Не удалось открыть фото'); } finally { busy(false); }
  }
  async function open(p) {
    busy('Открываю фото…');
    try {
      const a = await api.DB.getAsset(p.asset); if (!a) throw new Error('нет файла');
      start(p, await decodeBlob(a.data));
    } catch (e) { console.error(e); toast('Не удалось открыть фото'); } finally { busy(false); }
  }
  function start(p, src) {
    p.edit = p.edit || editDefault();
    st = { p, src }; hist = [snap()]; hi = 0; tool = 'light'; selLayer = null; geoKey = ''; compare = false; cropBox = null;
    host.classList.add('on'); document.body.classList.add('pm');
    buildShell(); build(); fit(); draw(); updateBtns();
  }
  function close() {
    if (!st) return; save.flush(); host.classList.remove('on'); document.body.classList.remove('pm'); st = null; host.innerHTML = '';
  }

  /* ---------- геометрия ---------- */
  const E = () => st.p.edit;
  function frameDims(g) { const odd = g.rot % 180 !== 0; return odd ? [st.src.height, st.src.width] : [st.src.width, st.src.height]; }
  function strScale(g, bw, bh) { const a = Math.abs(g.angle) * Math.PI / 180; return Math.cos(a) + Math.sin(a) * Math.max(bw / bh, bh / bw); }
  function geoCanvas(g, maxSide, full) {
    const [bw, bh] = frameDims(g), r = full ? { x: 0, y: 0, w: 1, h: 1 } : g.rect;
    const k = Math.min(1, maxSide / Math.max(bw * r.w, bh * r.h)), W = Math.max(1, Math.round(bw * r.w * k)), H = Math.max(1, Math.round(bh * r.h * k));
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.translate(bw * k / 2 - r.x * bw * k, bh * k / 2 - r.y * bh * k);
    x.rotate((g.rot + g.angle) * Math.PI / 180);
    const s = strScale(g, bw, bh) * k;
    x.scale((g.fh ? -1 : 1) * s, (g.fv ? -1 : 1) * s);
    x.drawImage(st.src, -st.src.width / 2, -st.src.height / 2);
    return c;
  }

  /* ---------- отрисовка ---------- */
  function paramsNow() { const e = E(); return F.withFilter(e.P, e.filter, e.fk); }
  function overlays(x, W, H, layers, skip) {
    for (const l of layers) {
      if (l.type === 'draw') {
        x.strokeStyle = l.color; x.fillStyle = l.color; x.lineWidth = l.size * H; x.lineCap = 'round'; x.lineJoin = 'round';
        x.beginPath(); l.pts.forEach(([a, b], i) => (i ? x.lineTo(a * W, b * H) : x.moveTo(a * W, b * H)));
        if (l.pts.length === 1) { x.beginPath(); x.arc(l.pts[0][0] * W, l.pts[0][1] * H, l.size * H / 2, 0, 7); x.fill(); } else x.stroke();
      } else if (l.type === 'text' && l.id !== skip) {
        const fs = l.size * H; x.font = `${l.bold ? 700 : 500} ${fs}px -apple-system,"SF Pro Display","Segoe UI",Roboto,Helvetica,Arial,sans-serif`;
        x.textAlign = 'center'; x.textBaseline = 'middle';
        const lines = l.text.split('\n'), lh = fs * 1.2, w = Math.max(...lines.map((s) => x.measureText(s).width)), h = lh * lines.length, cx = l.x * W, cy = l.y * H;
        bbox.set(l.id, [cx - w / 2 - fs * 0.3, cy - h / 2 - fs * 0.15, w + fs * 0.6, h + fs * 0.3]);
        if (l.bg) { x.fillStyle = l.color === '#000000' ? 'rgba(255,255,255,.85)' : 'rgba(0,0,0,.6)'; const [bx, by, bw, bh] = bbox.get(l.id); x.beginPath(); x.roundRect ? x.roundRect(bx, by, bw, bh, fs * 0.3) : x.rect(bx, by, bw, bh); x.fill(); }
        x.fillStyle = l.color;
        if (l.shadow !== false && !l.bg) { x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = fs * 0.12; }
        x.save(); if (l.rot) { x.translate(cx, cy); x.rotate(l.rot * Math.PI / 180); x.translate(-cx, -cy); }
        lines.forEach((s, i) => x.fillText(s, cx, cy - h / 2 + lh * (i + 0.5)));
        x.restore(); x.shadowBlur = 0; x.shadowColor = 'transparent';
      }
    }
  }
  function render(c, g, layers, P, opts = {}) {
    const W = c.width, H = c.height, x = c.getContext('2d');
    if (!opts.raw) {
      const id = x.getImageData(0, 0, W, H);
      F.process(id.data, W, H, P);
      for (const l of layers) if (l.type === 'hide') {
        const rx = Math.round(l.x * W), ry = Math.round(l.y * H), rw = Math.round(l.w * W), rh = Math.round(l.h * H);
        if (l.mode === 'blur') F.blurRegion(id.data, W, H, rx, ry, rw, rh, Math.max(3, Math.max(W, H) / 120)); else F.pixelate(id.data, W, H, rx, ry, rw, rh, Math.max(6, Math.max(W, H) / 60));
      }
      x.putImageData(id, 0, 0);
    }
    overlays(x, W, H, layers, opts.skip);
  }
  function draw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawNow(); }); }
  function drawNow() {
    if (!st) return;
    const e = E(), cropping = tool === 'crop', g = e.geo;
    const key = JSON.stringify([g.rot, g.angle, g.fh, g.fv, cropping ? 0 : g.rect, cropping]);
    if (key !== geoKey) { geoCv = geoCanvas(g, PREVIEW, cropping); geoKey = key; fit(); }
    cv.width = geoCv.width; cv.height = geoCv.height;
    const x = cv.getContext('2d'); x.drawImage(geoCv, 0, 0);
    render(cv, g, cropping ? [] : e.layers, compare ? F.defaults() : paramsNow(), { skip: textEditing });
    hist2();
    drawOv();
  }
  function fit() {
    const box = $('phStage'); if (!box || !geoCv) return;
    const r = box.getBoundingClientRect(), k = Math.min((r.width - 16) / geoCv.width, (r.height - 16) / geoCv.height), w = Math.floor(geoCv.width * k), h = Math.floor(geoCv.height * k);
    for (const c of [cv, ov]) { c.style.width = w + 'px'; c.style.height = h + 'px'; }
    ov.width = Math.round(w * (devicePixelRatio || 1)); ov.height = Math.round(h * (devicePixelRatio || 1));
  }
  function hist2() {
    const c = $('phHist'); if (!c) return;
    const H = F.histogram(cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, 6), g = c.getContext('2d'), w = c.width, h = c.height;
    g.clearRect(0, 0, w, h);
    let mx = 1; for (const k of 'rgb') for (let i = 1; i < 255; i++) mx = Math.max(mx, H[k][i]);
    g.globalCompositeOperation = 'lighter';
    [['r', 'rgba(255,70,70,.8)'], ['g', 'rgba(70,255,90,.8)'], ['b', 'rgba(80,130,255,.85)']].forEach(([k, col]) => {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
      for (let i = 0; i < 256; i++) g.lineTo(i / 255 * w, h - Math.min(1, H[k][i] / mx) * h);
      g.lineTo(w, h); g.fill();
    });
    g.globalCompositeOperation = 'source-over';
  }

  /* ---------- оболочка ---------- */
  let selLayer = null, textEditing = null;
  function buildShell() {
    host.innerHTML = `
      <header class="phh"><button class="ib" id="phHome" aria-label="${tt('Главная')}">${ic('home')}</button>
        <button class="pname" id="phName"></button>
        <button class="ib" id="phCmp" aria-label="${tt('Сравнить с оригиналом')}">${ic('compare')}</button>
        <button class="ib" id="phUndo" aria-label="${tt('Отменить')}">${ic('undo')}</button><button class="ib" id="phRedo" aria-label="${tt('Повторить')}">${ic('redo')}</button>
        <button class="ib ex" id="phExp" aria-label="${tt('Экспорт')}">${ic('share').replace(/#i-(\w+)/, '#i-$1-k')}</button></header>
      <main id="phStage"><div class="phcv"></div><canvas id="phHist" width="120" height="40" aria-hidden="true"></canvas></main>
      <section id="phPanel"></section><nav id="phBar" aria-label="${tt('Инструменты')}"></nav>`;
    const wrap = host.querySelector('.phcv'); wrap.append(cv, ov);
    $('phName').textContent = st.p.name;
    $('phHome').onclick = () => { close(); api.goHome(); };
    $('phName').onclick = async () => { const v = await promptDlg('Название проекта', st.p.name); if (v) { st.p.name = v; $('phName').textContent = v; save(); } };
    $('phUndo').onclick = undo; $('phRedo').onclick = redo;
    const on = (e) => { compare = true; draw(); e.preventDefault(); }, off = () => { if (compare) { compare = false; draw(); } };
    $('phCmp').addEventListener('pointerdown', on); window.addEventListener('pointerup', off); $('phCmp').addEventListener('pointercancel', off);
    $('phExp').onclick = exportSheet;
    $('phHist').onclick = () => $('phHist').classList.toggle('off');
    bindOverlay();
    if (window.ResizeObserver) new ResizeObserver(() => { if (st) { fit(); drawOv(); } }).observe($('phStage'));
    window.addEventListener('resize', () => { if (st) { fit(); drawOv(); } });
    renderBar($('phBar'), []);
  }
  function bar() {
    renderBar($('phBar'), TOOLS.map(([id, icon, label]) => ({ icon, label, tg: true, on: tool === id, fn: () => setTool(id) })));
  }
  function setTool(id) {
    if (tool === 'crop' && id !== 'crop') applyCrop(false);
    tool = id; selLayer = null; geoKey = ''; build(); draw();
  }

  /* ---------- шкальный ползунок ---------- */
  const scale = (o) => scaleSlider({ ...o, onChange: o.onChange || (() => commit()) });
  const P = () => E().P;
  const num = (key, label, min, max, grad, o = {}) => scale({ label, min, max, step: o.step || 1, value: P()[key], grad, fmt: o.fmt, onInput: (v) => { P()[key] = v; draw(); } });

  /* ---------- панели инструментов ---------- */
  function build() {
    bar();
    const p = $('phPanel'); p.innerHTML = ''; p.className = 'tool-' + tool;
    const sec = (title) => { const h = document.createElement('div'); h.className = 'psec'; h.textContent = tt(title); p.appendChild(h); };
    const reset = (fn) => { const b = button('Сбросить', 'sm', () => { fn(); commit(); build(); draw(); }); p.appendChild(b); };
    if (tool === 'light') {
      p.append(
        scale({ label: 'Экспозиция', min: -3, max: 3, step: 0.05, value: P().exposure, grad: GR.exp, fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(2) + ' EV', onInput: (v) => { P().exposure = v; draw(); } }),
        num('contrast', 'Контраст', -100, 100, GR.exp), num('highlights', 'Света', -100, 100, GR.exp), num('shadows', 'Тени', -100, 100, GR.exp),
        num('whites', 'Белые', -100, 100, GR.exp), num('blacks', 'Чёрные', -100, 100, GR.exp),
        scale({ label: 'Матовость', min: 0, max: 100, center: 0, value: P().fade, grad: GR.bw, fmt: (v) => String(v), onInput: (v) => { P().fade = v; draw(); } }));
      reset(() => { for (const k of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'fade']) P()[k] = 0; });
    } else if (tool === 'color') {
      p.append(num('temp', 'Температура', -100, 100, GR.temp), num('tint', 'Оттенок', -100, 100, GR.tint), num('saturation', 'Насыщенность', -100, 100, GR.sat), num('vibrance', 'Сочность', -100, 100, GR.sat));
      sec('Цветокоррекция теней и светов');
      const G = () => P().grade;
      p.append(
        scale({ label: 'Тени: цвет', min: 0, max: 360, value: G().sh, grad: RAINBOW, center: 0, fmt: (v) => v + '°', onInput: (v) => { G().sh = v; draw(); } }),
        scale({ label: 'Тени: сила', min: 0, max: 100, value: G().ss, grad: 'linear-gradient(90deg,#333,#9a9aa0)', fmt: String, onInput: (v) => { G().ss = v; draw(); } }),
        scale({ label: 'Света: цвет', min: 0, max: 360, value: G().hh, grad: RAINBOW, center: 0, fmt: (v) => v + '°', onInput: (v) => { G().hh = v; draw(); } }),
        scale({ label: 'Света: сила', min: 0, max: 100, value: G().hs, grad: 'linear-gradient(90deg,#333,#9a9aa0)', fmt: String, onInput: (v) => { G().hs = v; draw(); } }));
      reset(() => { for (const k of ['temp', 'tint', 'saturation', 'vibrance']) P()[k] = 0; P().grade = { sh: 0, ss: 0, hh: 0, hs: 0 }; });
    } else if (tool === 'hsl') {
      const sw = document.createElement('div'); sw.className = 'swr';
      for (const [k, name, h] of F.HSL_BANDS) {
        const b = document.createElement('button'); b.className = 'dot' + (hsb === k ? ' on' : ''); b.style.background = `hsl(${h},80%,55%)`; b.setAttribute('aria-label', tt(name));
        b.onclick = () => { hsb = k; build(); }; sw.appendChild(b);
      }
      p.appendChild(sw);
      const band = F.HSL_BANDS.find((x) => x[0] === hsb), v = P().hsl[hsb], hh = band[2];
      const mk = (i, label, grad) => scale({ label, min: -100, max: 100, value: v[i], grad, onInput: (x) => { v[i] = x; draw(); } });
      p.append(mk(0, 'Оттенок', `linear-gradient(90deg,hsl(${hh - 40},80%,55%),hsl(${hh},80%,55%),hsl(${hh + 40},80%,55%))`),
        mk(1, 'Насыщенность', `linear-gradient(90deg,#777,hsl(${hh},90%,55%))`), mk(2, 'Яркость', `linear-gradient(90deg,#000,hsl(${hh},80%,50%),#fff)`));
      reset(() => { P().hsl = F.defaults().hsl; });
    } else if (tool === 'detail') {
      p.append(num('clarity', 'Чёткость', -100, 100, GR.bw), scale({ label: 'Резкость', min: 0, max: 100, value: P().sharpen, grad: GR.bw, fmt: String, onInput: (v) => { P().sharpen = v; draw(); } }),
        num('vignette', 'Виньетка', -100, 100, GR.exp), scale({ label: 'Зерно', min: 0, max: 100, value: P().grain, grad: GR.bw, fmt: String, onInput: (v) => { P().grain = v; draw(); } }));
      reset(() => { for (const k of ['clarity', 'sharpen', 'vignette', 'grain']) P()[k] = 0; });
    } else if (tool === 'filters') buildFilters(p);
    else if (tool === 'curves') buildCurves(p);
    else if (tool === 'crop') buildCrop(p);
    else if (tool === 'text') buildText(p);
    else if (tool === 'sticker') buildSticker(p);
    else if (tool === 'draw') buildDraw(p);
    else if (tool === 'hide') buildHide(p);
  }

  function buildFilters(p) {
    const strip = document.createElement('div'); strip.className = 'fstrip';
    const base = document.createElement('canvas'); const s = 84 / Math.max(geoCv.width, geoCv.height); base.width = Math.max(1, Math.round(geoCv.width * s)); base.height = Math.max(1, Math.round(geoCv.height * s));
    base.getContext('2d').drawImage(geoCv, 0, 0, base.width, base.height);
    for (const [id, name] of F.FILTERS) {
      const b = document.createElement('button'); b.className = 'ft' + (E().filter === id ? ' on' : '');
      const c = document.createElement('canvas'); c.width = base.width; c.height = base.height; const x = c.getContext('2d'); x.drawImage(base, 0, 0);
      const im = x.getImageData(0, 0, c.width, c.height); F.process(im.data, c.width, c.height, F.withFilter(F.defaults(), id, 1)); x.putImageData(im, 0, 0);
      b.appendChild(c); const sp = document.createElement('span'); sp.textContent = tt(name); b.appendChild(sp);
      b.onclick = () => { E().filter = id; E().fk = 1; commit(); build(); draw(); };
      strip.appendChild(b);
    }
    p.appendChild(strip);
    p.appendChild(scale({ label: 'Сила фильтра', min: 0, max: 100, value: Math.round(E().fk * 100), grad: GR.bw, fmt: (v) => v + '%', center: 100, onInput: (v) => { E().fk = v / 100; draw(); } }));
  }

  function buildCurves(p) {
    const row = seg([['rgb', 'RGB'], ['r', 'R'], ['g', 'G'], ['b', 'B']], chan, (v) => { chan = v; build(); });
    p.appendChild(row);
    const c = document.createElement('canvas'); c.className = 'crv'; c.width = 480; c.height = 480; p.appendChild(c);
    const pts = P().curves[chan], col = { rgb: '#fff', r: '#ff5a50', g: '#4cd964', b: '#4f8cff' }[chan];
    const paint = () => {
      const g = c.getContext('2d'), W = c.width; g.clearRect(0, 0, W, W);
      g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = 2; for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(i * W / 4, 0); g.lineTo(i * W / 4, W); g.moveTo(0, i * W / 4); g.lineTo(W, i * W / 4); g.stroke(); }
      g.strokeStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.moveTo(0, W); g.lineTo(W, 0); g.stroke();
      const lut = F.curveLut(pts); g.strokeStyle = col; g.lineWidth = 4; g.beginPath();
      for (let i = 0; i < 256; i++) { const x = i / 255 * W, y = W - lut[i] * W; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
      g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 3;
      for (const [x, y] of pts) { g.beginPath(); g.arc(x * W, W - y * W, 11, 0, 7); g.fill(); g.stroke(); }
    };
    let drag = -1;
    const pos = (e) => { const r = c.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width), clamp(1 - (e.clientY - r.top) / r.height)]; };
    const near = (x, y) => { let b = -1, bd = 0.07; pts.forEach((q, i) => { const d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; b = i; } }); return b; };
    c.onpointerdown = (e) => {
      c.setPointerCapture(e.pointerId); const [x, y] = pos(e); let i = near(x, y);
      if (i < 0) { pts.push([x, y]); pts.sort((a, b) => a[0] - b[0]); i = pts.findIndex((q) => q[0] === x && q[1] === y); }
      drag = i; paint(); draw();
    };
    c.onpointermove = (e) => {
      if (drag < 0) return; const [x, y] = pos(e), last = pts.length - 1;
      const lo = drag === 0 ? 0 : pts[drag - 1][0] + 0.01, hi = drag === last ? 1 : pts[drag + 1][0] - 0.01;
      pts[drag] = [drag === 0 ? 0 : drag === last ? 1 : clamp(x, lo, hi), y]; paint(); draw();
    };
    c.onpointerup = c.onpointercancel = () => { if (drag >= 0) { drag = -1; commit(); } };
    c.ondblclick = (e) => { const [x, y] = pos(e), i = near(x, y); if (i > 0 && i < pts.length - 1) { pts.splice(i, 1); paint(); draw(); commit(); } };
    paint();
    const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Коснитесь линии, чтобы добавить точку, и потяните. Двойной тап по точке удаляет её.'); p.appendChild(n);
    p.appendChild(button('Сбросить кривую', 'sm', () => { P().curves[chan] = [[0, 0], [1, 1]]; commit(); build(); draw(); }));
  }

  /* ---------- обрезка ---------- */
  function ratioPx(a) { const [bw, bh] = frameDims(E().geo); return a === 'orig' ? bw / bh : a; }
  function setBoxAspect(a) {
    const r = a === null || a === undefined ? null : ratioPx(a);
    E().geo.aspect = a === null ? 'free' : String(a);
    if (r) {
      const [bw, bh] = frameDims(E().geo); let w = cropBox.w, h = w * bw / (r * bh);
      if (h > 1) { h = 1; w = h * r * bh / bw; }
      const cx = cropBox.x + cropBox.w / 2, cy = cropBox.y + cropBox.h / 2;
      cropBox = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
    }
    drawOv();
  }
  let aspectSel = 'free';
  function buildCrop(p) {
    if (!cropBox) cropBox = { ...E().geo.rect };
    const row = document.createElement('div'); row.className = 'fstrip chips';
    for (const [id, label, val] of ASPECTS) {
      const b = document.createElement('button'); b.className = 'chip' + (aspectSel === id ? ' on' : ''); b.textContent = tt(label);
      b.onclick = () => { aspectSel = id; row.querySelectorAll('.chip').forEach((x) => x.classList.remove('on')); b.classList.add('on'); setBoxAspect(val); }; row.appendChild(b);
    }
    p.appendChild(row);
    const g = E().geo;
    p.appendChild(scale({ label: 'Выравнивание', min: -45, max: 45, step: 0.1, value: g.angle, grad: 'linear-gradient(90deg,#2c2c30,#4a4a50)', fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(1) + '°', onInput: (v) => { g.angle = v; geoKey = ''; draw(); }, onChange: () => commit() }));
    const r2 = document.createElement('div'); r2.className = 'row2';
    const mkb = (icon, label, fn) => { const b = document.createElement('button'); b.className = 'btn sm ico'; b.innerHTML = ic(icon) + `<span>${tt(label)}</span>`; b.onclick = fn; return b; };
    const resetBox = () => { cropBox = { x: 0, y: 0, w: 1, h: 1 }; g.rect = { x: 0, y: 0, w: 1, h: 1 }; geoKey = ''; commit(); draw(); };
    r2.append(mkb('rotate', 'Повернуть', () => { g.rot = (g.rot + 90) % 360; resetBox(); }), mkb('flip', 'Отразить', () => { g.fh = !g.fh; geoKey = ''; commit(); draw(); }),
      mkb('flip', 'Вверх ногами', () => { g.fv = !g.fv; geoKey = ''; commit(); draw(); }));
    p.appendChild(r2);
    const r3 = document.createElement('div'); r3.className = 'row2';
    r3.append(button('Сбросить', '', () => { E().geo = geoDefault(); aspectSel = 'free'; cropBox = null; geoKey = ''; commit(); build(); draw(); }), button('Готово', 'w', () => { applyCrop(true); setTool('light'); }));
    p.appendChild(r3);
  }
  function applyCrop(commitIt) {
    if (cropBox) {
      const b = cropBox; E().geo.rect = { x: clamp(b.x), y: clamp(b.y), w: clamp(b.w, 0.02, 1), h: clamp(b.h, 0.02, 1) };
      cropBox = null; geoKey = '';
      if (commitIt) commit();
    }
  }

  /* ---------- текст, рисунок, скрытие ---------- */
  const layersOf = (t) => E().layers.filter((l) => l.type === t);
  function swatches(cur, fn) {
    const r = document.createElement('div'); r.className = 'swr';
    for (const c of COLORS) { const b = document.createElement('button'); b.className = 'dot' + (c === cur ? ' on' : ''); b.style.background = c; b.setAttribute('aria-label', c); b.onclick = () => { fn(c); r.querySelectorAll('.dot').forEach((x) => x.classList.remove('on')); b.classList.add('on'); }; r.appendChild(b); }
    return r;
  }
  function buildText(p) {
    p.appendChild(button('Добавить текст', 'w', async () => {
      const v = await promptDlg('Текст', '');
      if (!v) return;
      const l = { id: api.uid('l'), type: 'text', text: v, x: 0.5, y: 0.5, size: 0.07, color: '#ffffff', bold: true, bg: false };
      E().layers.push(l); selLayer = l.id; commit(); build(); draw();
    }));
    const l = E().layers.find((x) => x.id === selLayer && x.type === 'text');
    if (!l) { const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Нажмите на текст на фото, чтобы выбрать его, и перетаскивайте.'); p.appendChild(n); return; }
    p.appendChild(scale({ label: 'Размер', min: 2, max: 25, step: 0.5, value: Math.round(l.size * 100 * 2) / 2, center: 7, grad: GR.bw, fmt: (v) => String(v), onInput: (v) => { l.size = v / 100; draw(); } }));
    p.appendChild(scale({ label: 'Поворот', min: -180, max: 180, step: 1, value: l.rot || 0, center: 0, grad: GR.bw, fmt: (v) => v + '°', onInput: (v) => { l.rot = v; draw(); } }));
    p.appendChild(swatches(l.color, (c) => { l.color = c; commit(); draw(); }));
    const r = document.createElement('div'); r.className = 'row2';
    r.append(button(l.bold ? 'Жирный: вкл' : 'Жирный: выкл', '', () => { l.bold = !l.bold; commit(); build(); draw(); }), button(l.bg ? 'Подложка: вкл' : 'Подложка: выкл', '', () => { l.bg = !l.bg; commit(); build(); draw(); }));
    p.appendChild(r);
    const r2 = document.createElement('div'); r2.className = 'row2';
    r2.append(button('Изменить текст', '', async () => { const v = await promptDlg('Текст', l.text); if (v) { l.text = v; commit(); draw(); } }), button('Удалить', 'd', () => { E().layers = E().layers.filter((x) => x !== l); selLayer = null; commit(); build(); draw(); }));
    p.appendChild(r2);
  }
  const STICKERS = '😀 😂 😍 🥰 😎 🤩 😭 😡 👍 👏 🙏 💪 🔥 ✨ ⭐ 💥 ❤️ 💔 💯 🎉 🎁 🎈 🎵 🎬 📍 ☀️ 🌙 ⚡ 🌈 ☁️ ❄️ 🌸 🍀 🍕 🍔 ☕ 🍰 🚗 ✈️ ⚽ 🐶 🐱 🦋 👑 💎 👀 ✅ ❌ ➡️ ⬅️ ⬆️ ⬇️ ❗ ❓'.split(' ');
  function buildSticker(p) {
    const g = document.createElement('div'); g.className = 'stg';
    for (const s of STICKERS) { const b = document.createElement('button'); b.textContent = s; b.setAttribute('aria-label', s); b.onclick = () => { const l = { id: api.uid('l'), type: 'text', text: s, x: 0.5, y: 0.5, size: 0.16, color: '#ffffff', bold: false, bg: false, shadow: false }; E().layers.push(l); selLayer = l.id; commit(); const keep = l.id; setTool('text'); selLayer = keep; build(); draw(); }; g.appendChild(b); }
    p.appendChild(g);
    const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Нажмите наклейку — она появится в центре. Потом её можно перетащить, а размер и поворот меняются ползунками.'); p.appendChild(n);
  }
  let brush = { color: '#ff3b30', size: 0.012 }, hideMode = 'pixel';
  function buildDraw(p) {
    p.appendChild(swatches(brush.color, (c) => { brush.color = c; }));
    p.appendChild(scale({ label: 'Толщина', min: 0.4, max: 5, step: 0.1, value: brush.size * 100, center: 1.2, grad: GR.bw, fmt: (v) => v.toFixed(1), onInput: (v) => { brush.size = v / 100; } }));
    const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Рисуйте пальцем по фото.'); p.appendChild(n);
    p.appendChild(button('Стереть последний штрих', '', () => { const i = E().layers.map((l) => l.type).lastIndexOf('draw'); if (i >= 0) { E().layers.splice(i, 1); commit(); draw(); } }));
  }
  function buildHide(p) {
    p.appendChild(seg([['pixel', 'Пиксели'], ['blur', 'Размытие']], hideMode, (v) => { hideMode = v; }));
    const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Обведите область пальцем: лица, номера, документы. Скрытие необратимо только после экспорта.'); p.appendChild(n);
    p.appendChild(button('Убрать последнюю область', '', () => { const i = E().layers.map((l) => l.type).lastIndexOf('hide'); if (i >= 0) { E().layers.splice(i, 1); commit(); draw(); } }));
  }

  /* ---------- оверлей: жесты на фото ---------- */
  let live = null;     // текущий штрих / прямоугольник / перетаскивание
  function norm(e) { const r = ov.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)]; }
  function bindOverlay() {
    ov.style.touchAction = 'none';
    ov.onpointerdown = (e) => {
      if (!st) return; ov.setPointerCapture(e.pointerId); const [x, y] = norm(e);
      if (tool === 'crop' && cropBox) {
        const r = ov.getBoundingClientRect(), b = cropBox, px = (e.clientX - r.left), py = (e.clientY - r.top), L = b.x * r.width, T = b.y * r.height, R = (b.x + b.w) * r.width, B = (b.y + b.h) * r.height, m = 26;
        const nl = Math.abs(px - L) < m, nr = Math.abs(px - R) < m, nt = Math.abs(py - T) < m, nb = Math.abs(py - B) < m;
        const inside = px > L && px < R && py > T && py < B;
        live = { kind: 'crop', nl, nr, nt, nb, move: !(nl || nr || nt || nb) && inside, x0: x, y0: y, b: { ...b } };
        if (!(nl || nr || nt || nb || inside)) live = null;
      } else if (tool === 'draw') {
        const l = { id: api.uid('l'), type: 'draw', color: brush.color, size: brush.size, pts: [[x, y]] }; E().layers.push(l); live = { kind: 'draw', l }; draw();
      } else if (tool === 'hide') { live = { kind: 'hide', x0: x, y0: y, x, y }; }
      else if (tool === 'text') {
        const W = cv.width, H = cv.height; let hit = null;
        for (const l of [...E().layers].reverse()) if (l.type === 'text') { const bb = bbox.get(l.id); if (bb && x * W >= bb[0] && x * W <= bb[0] + bb[2] && y * H >= bb[1] && y * H <= bb[1] + bb[3]) { hit = l; break; } }
        if (hit) { selLayer = hit.id; live = { kind: 'move', l: hit, dx: hit.x - x, dy: hit.y - y }; build(); draw(); }
        else { selLayer = null; build(); draw(); }
      }
    };
    ov.onpointermove = (e) => {
      if (!live) return; const [x, y] = norm(e);
      if (live.kind === 'draw') { live.l.pts.push([x, y]); draw(); }
      else if (live.kind === 'hide') { live.x = x; live.y = y; drawOv(); }
      else if (live.kind === 'move') { live.l.x = clamp(x + live.dx); live.l.y = clamp(y + live.dy); draw(); }
      else if (live.kind === 'crop') {
        const L = live, b = { ...L.b }, dx = x - L.x0, dy = y - L.y0;
        if (L.move) { b.x = clamp(L.b.x + dx, 0, 1 - b.w); b.y = clamp(L.b.y + dy, 0, 1 - b.h); }
        else {
          if (L.nl) { const nx = clamp(L.b.x + dx, 0, L.b.x + L.b.w - 0.05); b.w = L.b.x + L.b.w - nx; b.x = nx; }
          if (L.nr) b.w = clamp(L.b.w + dx, 0.05, 1 - L.b.x);
          if (L.nt) { const ny = clamp(L.b.y + dy, 0, L.b.y + L.b.h - 0.05); b.h = L.b.y + L.b.h - ny; b.y = ny; }
          if (L.nb) b.h = clamp(L.b.h + dy, 0.05, 1 - L.b.y);
          const a = E().geo.aspect; if (a !== 'free') {
            const [bw, bh] = frameDims(E().geo), r = ratioPx(a === 'orig' ? 'orig' : parseFloat(a)); const nh = b.w * bw / (r * bh);
            if (L.nt) { b.y = b.y + b.h - nh; b.h = nh; } else b.h = nh;
            if (b.y < 0 || b.y + b.h > 1) { b.h = clamp(b.h, 0.05, 1); b.y = clamp(b.y, 0, 1 - b.h); b.w = b.h * r * bh / bw; }
          }
        }
        cropBox = b; drawOv();
      }
    };
    ov.onpointerup = ov.onpointercancel = () => {
      if (!live) return;
      if (live.kind === 'hide') {
        const x = Math.min(live.x0, live.x), y = Math.min(live.y0, live.y), w = Math.abs(live.x - live.x0), h = Math.abs(live.y - live.y0);
        if (w > 0.01 && h > 0.01) E().layers.push({ id: api.uid('l'), type: 'hide', mode: hideMode, x, y, w, h });
        live = null; commit(); draw(); return;
      }
      live = null; commit(); drawOv();
    };
  }
  function drawOv() {
    const g = ov.getContext('2d'), W = ov.width, H = ov.height; g.clearRect(0, 0, W, H);
    const d = devicePixelRatio || 1;
    if (tool === 'crop' && cropBox) {
      const b = cropBox, x = b.x * W, y = b.y * H, w = b.w * W, h = b.h * H;
      g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(0, 0, W, y); g.fillRect(0, y + h, W, H - y - h); g.fillRect(0, y, x, h); g.fillRect(x + w, y, W - x - w, h);
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = d; g.beginPath();
      for (let i = 1; i < 3; i++) { g.moveTo(x + w * i / 3, y); g.lineTo(x + w * i / 3, y + h); g.moveTo(x, y + h * i / 3); g.lineTo(x + w, y + h * i / 3); } g.stroke();
      g.strokeStyle = '#fff'; g.lineWidth = 2 * d; g.strokeRect(x, y, w, h);
      g.lineWidth = 5 * d; g.lineCap = 'round'; const c = 22 * d; g.beginPath();
      [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]].forEach(([cx, cy, sx, sy]) => { g.moveTo(cx, cy + sy * c); g.lineTo(cx, cy); g.lineTo(cx + sx * c, cy); }); g.stroke();
    }
    if (tool === 'text' && selLayer && bbox.get(selLayer)) {
      const bb = bbox.get(selLayer), k = W / cv.width; g.setLineDash([6 * d, 5 * d]); g.strokeStyle = '#fff'; g.lineWidth = 1.5 * d; g.strokeRect(bb[0] * k, bb[1] * k, bb[2] * k, bb[3] * k);
    }
    if (live && live.kind === 'hide') { g.setLineDash([6 * d, 5 * d]); g.strokeStyle = '#fff'; g.lineWidth = 2 * d; g.strokeRect(Math.min(live.x0, live.x) * W, Math.min(live.y0, live.y) * H, Math.abs(live.x - live.x0) * W, Math.abs(live.y - live.y0) * H); }
    g.setLineDash([]);
  }

  /* ---------- экспорт ---------- */
  const fmtOpt = { type: 'image/jpeg', q: 92, size: 0 };
  function exportSheet() {
    let blob = null;
    openSheet('Экспорт фото', (b, ap) => {
      const [bw, bh] = frameDims(E().geo), long = Math.round(Math.max(bw * E().geo.rect.w, bh * E().geo.rect.h));
      b.appendChild(seg([['image/jpeg', 'JPEG'], ['image/png', 'PNG'], ['image/webp', 'WebP']], fmtOpt.type, (v) => { fmtOpt.type = v; q.style.display = v === 'image/png' ? 'none' : ''; }));
      const q = scale({ label: 'Качество', min: 50, max: 100, value: fmtOpt.q, center: 92, grad: GR.bw, fmt: (v) => v + '%', onInput: (v) => { fmtOpt.q = v; }, onChange: () => {} }); b.appendChild(q);
      const sz = document.createElement('div'); sz.className = 'fld'; sz.innerHTML = `<div class="lb"><span>${tt('Размер (длинная сторона)')}</span></div>`;
      sz.appendChild(seg([[0, `${tt('Как есть')}: ${long}`], [2048, '2048'], [1080, '1080']], fmtOpt.size, (v) => { fmtOpt.size = v; })); b.appendChild(sz);
      const st2 = document.createElement('div'); st2.className = 'note'; b.appendChild(st2);
      const go = button('Создать файл', 'w', async () => {
        go.disabled = true; st2.textContent = tt('Обрабатываю…'); await new Promise((r) => setTimeout(r, 40));
        try {
          const e = E(), max = fmtOpt.size || MAXSRC, c = geoCanvas(e.geo, max, false);
          render(c, e.geo, e.layers, paramsNow());
          blob = await new Promise((res) => c.toBlob(res, fmtOpt.type, fmtOpt.q / 100));
          if (!blob) throw new Error('blob');
          st2.textContent = `${tt('Готово · ')}${c.width}×${c.height} · ${fmtBytes(blob.size)}`;
          const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[blob.type] || 'jpg';
          b.appendChild(button('Сохранить / Поделиться', 'w', () => api.saveBlob(blob, (st.p.name || 'Фото').replace(/[\\/:*?"<>|]+/g, '') + '.' + ext)));
          go.style.display = 'none';
        } catch (err) { console.error(err); st2.textContent = tt('Не удалось создать файл. Попробуйте размер поменьше.'); go.disabled = false; }
      });
      b.appendChild(go);
    });
  }

  return { create, open, close, isOpen: () => !!st, current: () => st && st.p.id };
}
