/* Таймлайн: неподвижный курсор по центру, содержимое едет под ним.
   Время = scrollLeft / pps. Жесты: щипок двумя пальцами, перенос клипа, обрезка краёв. */
import { $, clamp, fmtSec, fmt } from './util.js';
import { dur, rate, envAt, total, clipById, snapshot, placeClip, trimBounds, trimClip, snapPoints, nearestSnap, SNAP_PX, gridOn, gridPoints } from './model.js';
import { ic } from './ui.js';
import { t as tr_ } from './i18n.js';

export const PPS_MIN = 2, PPS_MAX = 800;

export function createTimeline(S, cb) {
  const sc = $('scroller'), stage = $('stage'), heads = $('heads'), tbody = $('tbody');
  const ruler = $('ruler'), ph = $('playhead'), ov = $('ov'), tl = $('tl');
  let W = 300, rowH = 64, expect = 0, lastWave = -1e9, nodes = new Map(), pinching = false, justDragged = false, raf = 0;
  const HEAD = () => $('heads').offsetWidth || 44;
  const X = (t) => W / 2 + t * S.pps;
  const nTr = () => S.p.tracks.length;

  /* ---------- размеры ---------- */
  function measure() {
    W = sc.clientWidth || 300;
    const avail = tbody.clientHeight - 40;
    rowH = clamp(Math.floor(avail / Math.max(nTr(), 2)), 56, 110);
    ph.style.left = HEAD() + W / 2 + 'px';
    const r = ruler.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    ruler.width = Math.round(r.width * d); ruler.height = Math.round(24 * d);
    const o = ov.getBoundingClientRect();
    ov.width = Math.round(o.width * d); ov.height = Math.round(o.height * d);
  }
  function stageWidth() {
    let end = total(S.p);
    return Math.ceil(W + Math.max(end, 0) * S.pps);
  }

  /* ---------- полная перестройка (после правок) ---------- */
  function render() {
    measure();
    const p = S.p;
    heads.innerHTML = '';
    stage.innerHTML = '';
    nodes.clear();
    stage.style.height = nTr() * rowH + 'px';
    sc.style.height = nTr() * rowH + 'px';
    p.tracks.forEach((t, i) => {
      const h = document.createElement('div');
      h.className = 'head' + (t.id === S.cur ? ' cur' : '') + (t.mute ? ' muted' : '') + (t.lock ? ' lock' : '');
      h.style.height = rowH + 'px';
      h.innerHTML = `<button class="num" aria-label="${tr_(`Дорожка ${i + 1}: настройки`)}">${i + 1}</button>` +
        `<button class="mt" aria-label="${tr_(t.mute ? 'Включить звук' : 'Выключить звук')}">${ic(t.mute ? 'mute' : 'vol')}</button>`;
      h.querySelector('.num').onclick = () => cb.onTrack(t.id);
      h.querySelector('.mt').onclick = () => cb.onMute(t.id);
      heads.appendChild(h);
      const r = document.createElement('div');
      r.className = 'row' + (t.id === S.cur ? ' cur' : '') + (t.lock ? ' lock' : '');
      r.style.top = i * rowH + 'px'; r.style.height = rowH + 'px';
      r.dataset.tr = t.id;
      stage.appendChild(r);
    });
    const add = document.createElement('button');
    add.id = 'addTr'; add.textContent = '+'; add.setAttribute('aria-label', tr_('Добавить дорожку'));
    add.hidden = nTr() >= 6;
    add.onclick = () => cb.onAddTrack();
    heads.appendChild(add);
    for (const m of p.markers) {
      const k = document.createElement('div');
      k.className = 'mk'; k.dataset.t = m; stage.appendChild(k);
    }
    for (const c of p.clips) {
      const n = document.createElement('div');
      n.className = 'clip'; n.dataset.id = c.id;
      n.innerHTML = '<canvas></canvas><span class="nm"></span><i class="h l" data-h="l"></i><i class="h r" data-h="r"></i>';
      const s = S.sources.get(c.src);
      n.querySelector('.nm').textContent = c.name || (s ? s.name : tr_('(нет файла)'));
      stage.appendChild(n);
      nodes.set(c.id, n);
    }
    layout();
    markSel();
    $('empty').classList.toggle('off', p.clips.length > 0);
  }

  /* ---------- раскладка без пересоздания узлов ---------- */
  function layoutClip(c) {
    const n = nodes.get(c.id);
    if (!n) return;
    const i = Math.max(0, S.p.tracks.findIndex((t) => t.id === c.tr));
    n.style.left = X(c.at) + 'px';
    n.style.width = Math.max(2, dur(c) * S.pps) + 'px';
    n.style.top = i * rowH + 4 + 'px';
    n.style.height = rowH - 8 + 'px';
    const tr = S.p.tracks[i];
    n.classList.toggle('dim', !!(tr && (tr.mute || (S.p.tracks.some((x) => x.solo) && !tr.solo))));
    const need = X(c.at + dur(c)) + W / 2;
    if (need > stage.offsetWidth) stage.style.width = need + 'px';
  }
  function layout() {
    stage.style.width = stageWidth() + 'px';
    for (const c of S.p.clips) layoutClip(c);
    stage.querySelectorAll('.mk').forEach((k) => { k.style.left = X(+k.dataset.t) + 'px'; });
    const gb = S.p.grid;
    if (gridOn(S.p) && 60 / gb.bpm * S.pps >= 9) {
      const bw = 60 / gb.bpm * S.pps;
      stage.style.backgroundImage = 'linear-gradient(90deg, rgba(255,255,255,.07) 1px, transparent 1px)';
      stage.style.backgroundSize = bw + 'px 100%';
      stage.style.backgroundPosition = (X(gb.off || 0) % bw) + 'px 0';
    } else stage.style.backgroundImage = 'none';
    waves(true);
    drawRuler();
    drawOverview();
  }
  function markSel() {
    for (const [id, n] of nodes) n.classList.toggle('sel', id === S.sel || S.multi.has(id));
  }

  /* ---------- волна ---------- */
  function drawWave(c) {
    const n = nodes.get(c.id), s = S.sources.get(c.src);
    if (!n || !s) return;
    const cv = n.querySelector('canvas');
    const left = X(c.at), w = dur(c) * S.pps;
    const v0 = Math.max(left, sc.scrollLeft - 300), v1 = Math.min(left + w, sc.scrollLeft + W + 300);
    if (v1 <= v0) { cv.width = 0; return; }
    const d = Math.min(2, devicePixelRatio || 1), h = rowH - 8;
    cv.style.left = v0 - left + 'px'; cv.style.width = v1 - v0 + 'px';
    cv.width = Math.ceil((v1 - v0) * d); cv.height = Math.ceil(h * d);
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = S.sel === c.id ? '#fff' : 'rgba(255,255,255,.72)';
    const { amp, bps } = s.peaks, cl = dur(c);
    const step = Math.max(1, Math.round(2 * d)), mid = cv.height / 2, H = cv.height * 0.84;
    const fi = c.fi > 0 ? Math.min(c.fi, cl / 2) : 0, fo = c.fo > 0 ? Math.min(c.fo, cl / 2) : 0;
    for (let x = 0; x < cv.width; x += step) {
      const rt = rate(c);
      const o0 = c.start + ((v0 - left) + x / d) / S.pps * rt;
      const o1 = c.start + ((v0 - left) + (x + step) / d) / S.pps * rt;
      let i0 = Math.floor(o0 * bps), i1 = Math.max(i0, Math.floor(o1 * bps));
      i0 = Math.max(0, i0); i1 = Math.min(amp.length - 1, i1);
      let m = 0;
      for (let i = i0; i <= i1; i++) if (amp[i] > m) m = amp[i];
      const off = (o0 - c.start) / rt;
      let e = 1;
      if (fi && off < fi) e = Math.min(e, off / fi);
      if (fo && cl - off < fo) e = Math.min(e, (cl - off) / fo);
      const a = Math.min(1, m * c.gain * Math.max(0, e) * envAt(c, o0));
      const bh = Math.max(1.5 * d, a * H);
      g.fillRect(x, mid - bh / 2, Math.max(1, step - d * 0.6), bh);
    }
  }
  function waves(force) {
    if (!force && Math.abs(sc.scrollLeft - lastWave) < 150) return;
    lastWave = sc.scrollLeft;
    for (const c of S.p.clips) drawWave(c);
  }
  const redrawWave = (c) => drawWave(c);

  /* ---------- линейка ---------- */
  function drawRuler() {
    const d = ruler.width / (ruler.getBoundingClientRect().width || 1), g = ruler.getContext('2d');
    g.clearRect(0, 0, ruler.width, ruler.height);
    g.font = `${10 * d}px -apple-system,Segoe UI,sans-serif`;
    g.textBaseline = 'middle';
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
    const st = steps.find((s) => s * S.pps >= 64) || 3600;
    const sub = st >= 1 ? (st >= 10 ? 5 : st === 5 ? 5 : 4) : 5;
    const t0 = (sc.scrollLeft - W / 2) / S.pps, t1 = t0 + W / S.pps;
    const minor = st / sub;
    for (let t = Math.max(0, Math.floor(t0 / minor) * minor); t <= t1 + minor; t += minor) {
      const x = (W / 2 + t * S.pps - sc.scrollLeft) * d;
      const major = Math.abs(t / st - Math.round(t / st)) < 1e-6;
      g.fillStyle = major ? 'rgba(255,255,255,.7)' : 'rgba(255,255,255,.28)';
      g.fillRect(x, ruler.height - (major ? 10 : 5) * d, d, (major ? 10 : 5) * d);
      if (major) {
        g.fillStyle = 'rgba(255,255,255,.55)';
        const lbl = st < 1 ? t.toFixed(1) + tr_('с') : fmtSec(t);
        g.fillText(lbl, x + 4 * d, 8 * d);
      }
    }
    if (gridOn(S.p)) {
      const beat = 60 / S.p.grid.bpm, off = S.p.grid.off || 0, nb = S.p.grid.beats || 4;
      if (beat * S.pps >= 9) {
        for (let k = Math.ceil((t0 - off) / beat); off + k * beat <= t1; k++) {
          const x = (W / 2 + (off + k * beat) * S.pps - sc.scrollLeft) * d, bar = ((k % nb) + nb) % nb === 0;
          g.fillStyle = bar ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.45)';
          g.fillRect(x, 0, d, (bar ? 8 : 4) * d);
        }
      }
    }
    g.fillStyle = '#fff';
    for (const m of S.p.markers) {
      const x = (W / 2 + m * S.pps - sc.scrollLeft) * d;
      if (x < -10 || x > ruler.width + 10) continue;
      g.beginPath(); g.moveTo(x - 4 * d, 12 * d); g.lineTo(x + 4 * d, 12 * d); g.lineTo(x, 20 * d); g.fill();
    }
  }

  /* ---------- обзор ---------- */
  function drawOverview() {
    const r = ov.getBoundingClientRect(), d = ov.width / (r.width || 1), g = ov.getContext('2d');
    g.clearRect(0, 0, ov.width, ov.height);
    const T = Math.max(total(S.p), 1), w = ov.width, h = ov.height, n = nTr();
    const lh = h / n;
    g.fillStyle = 'rgba(255,255,255,.55)';
    for (const c of S.p.clips) {
      const i = S.p.tracks.findIndex((t) => t.id === c.tr);
      g.fillRect(c.at / T * w, i * lh + lh * 0.2, Math.max(1, dur(c) / T * w), lh * 0.6);
    }
    const a = (sc.scrollLeft / S.pps - W / 2 / S.pps + W / 2 / S.pps) / T; // начало видимой части = центр - W/2
    const v0 = (sc.scrollLeft / S.pps - W / 2 / S.pps) / T, v1 = (sc.scrollLeft / S.pps + W / 2 / S.pps) / T;
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = d;
    g.strokeRect(clamp(v0, 0, 1) * w, d, Math.max(2, (clamp(v1, 0, 1) - clamp(v0, 0, 1)) * w), h - 2 * d);
    g.fillStyle = '#fff'; g.fillRect(clamp(a, 0, 1) * w - d, 0, 2 * d, h);
  }
  let ovDrag = false;
  const ovSeek = (e) => { const r = ov.getBoundingClientRect(); cb.onScrub(clamp((e.clientX - r.left) / r.width, 0, 1) * Math.max(total(S.p), 1), true); };
  ov.onpointerdown = (e) => { ovDrag = true; ov.setPointerCapture(e.pointerId); ovSeek(e); };
  ov.onpointermove = (e) => { if (ovDrag) ovSeek(e); };
  ov.onpointerup = ov.onpointercancel = () => { ovDrag = false; };

  /* ---------- прокрутка ---------- */
  function setPlayhead(t) {
    const x = clamp(t, 0, total(S.p)) * S.pps;
    sc.scrollLeft = x;
    expect = sc.scrollLeft;
    tick();
  }
  function tick() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; drawRuler(); waves(false); drawOverview(); });
  }
  sc.addEventListener('scroll', () => {
    if (Math.abs(sc.scrollLeft - expect) > 1.5) {
      expect = sc.scrollLeft;
      cb.onScrub(sc.scrollLeft / S.pps, false);
      clearTimeout(snapTimer);
      snapTimer = setTimeout(scrubSnap, 260);
    }
    tick();
  }, { passive: true });

  /* После остановки прокрутки курсор прилипает к ближайшему маркеру или краю клипа. */
  let snapTimer = 0, touching = false;
  // пока палец на экране или идёт инерция, положение не трогаем: иначе iOS обрывает жест и шкала дёргается
  sc.addEventListener('touchstart', () => { touching = true; clearTimeout(snapTimer); }, { passive: true });
  const lift = () => { touching = false; clearTimeout(snapTimer); snapTimer = setTimeout(scrubSnap, 320); };
  sc.addEventListener('touchend', lift, { passive: true });
  sc.addEventListener('touchcancel', lift, { passive: true });
  function scrubSnap() {
    if (touching) return;
    if (!S.settings.snap || pinching || ovDrag || !S.p) return;
    const pts = [...S.p.markers, ...gridPoints(S.p, [S.playhead])];
    for (const c of S.p.clips) pts.push(c.at, c.at + dur(c));
    const q = nearestSnap(pts, S.playhead, SNAP_PX / S.pps);
    if (q == null || Math.abs(q - S.playhead) < 1e-4) return;
    setPlayhead(q);
    cb.onScrub(q, false);
    try { navigator.vibrate && navigator.vibrate(8); } catch (e) {}
  }

  function setPps(v, quiet) {
    const t = S.playhead;
    S.pps = clamp(v, PPS_MIN, PPS_MAX);
    layout();
    setPlayhead(t);
    if (!quiet) cb.onZoom && cb.onZoom();
  }

  /* ---------- щипок двумя пальцами ---------- */
  let p0 = 0, d0 = 0;
  const dist = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  const pinchStart = (e) => { if (e.touches.length === 2) { pinching = true; d0 = dist(e); p0 = S.pps; } };
  const pinchMove = (e) => {
    if (!pinching || e.touches.length !== 2) return;
    e.preventDefault();
    const v = p0 * dist(e) / Math.max(10, d0);
    if (!raf2) raf2 = requestAnimationFrame(() => { raf2 = 0; setPps(v, true); });
  };
  let raf2 = 0;
  const pinchEnd = (e) => { if (e.touches.length < 2) { pinching = false; } };
  for (const el of [sc, ruler, heads]) {
    el.addEventListener('touchstart', pinchStart, { passive: true });
    el.addEventListener('touchmove', pinchMove, { passive: false });
    el.addEventListener('touchend', pinchEnd, { passive: true });
    el.addEventListener('touchcancel', pinchEnd, { passive: true });
  }
  tl.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); setPps(S.pps * Math.exp(-e.deltaY * 0.01)); }
    else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.target.closest('#scroller,#ruler')) { e.preventDefault(); sc.scrollLeft += e.deltaY; }
  }, { passive: false });

  /* ---------- линейка: тап — перейти, перетаскивание — прокрутка ---------- */
  let rd = null;
  ruler.onpointerdown = (e) => { if (pinching) return; ruler.setPointerCapture(e.pointerId); rd = { x: e.clientX, s: sc.scrollLeft, m: false }; };
  ruler.onpointermove = (e) => {
    if (!rd || pinching) return;
    const dx = e.clientX - rd.x;
    if (Math.abs(dx) > 4) rd.m = true;
    if (rd.m) sc.scrollLeft = rd.s - dx;
  };
  ruler.onpointerup = (e) => {
    if (rd && !rd.m) {
      const r = ruler.getBoundingClientRect();
      cb.onScrub((sc.scrollLeft + (e.clientX - r.left) - W / 2) / S.pps, true);
    }
    rd = null;
  };
  ruler.onpointercancel = () => { rd = null; };

  /* ---------- клипы: выбор, перенос, обрезка ---------- */
  let lastTap = { id: null, t: 0 }, lp = null, justLong = false;
  stage.addEventListener('click', (e) => {
    if (justDragged) { justDragged = false; return; }
    if (justLong) { justLong = false; return; }
    const n = e.target.closest('.clip');
    if (n) {
      const now = Date.now();
      if (lastTap.id === n.dataset.id && now - lastTap.t < 320) { lastTap = { id: null, t: 0 }; cb.onDouble(n.dataset.id); return; }
      lastTap = { id: n.dataset.id, t: now };
      cb.onSelect(n.dataset.id); return;
    }
    const row = e.target.closest('.row');
    if (row) cb.onTrackTap(row.dataset.tr);
    cb.onSelect(null);
  });
  const lpCancel = () => { if (lp) { clearTimeout(lp.timer); lp = null; } };
  stage.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.clip') && !pinching) {
      lpCancel();
      const x = e.clientX, y = e.clientY;
      lp = { x, y, timer: setTimeout(() => {
        lp = null; justLong = true; setTimeout(() => { justLong = false; }, 600);
        const r = sc.getBoundingClientRect();
        try { navigator.vibrate && navigator.vibrate(12); } catch (er) {}
        cb.onLongPress(clamp((sc.scrollLeft + x - r.left - W / 2) / S.pps, 0, total(S.p)));
      }, 520) };
    }
    const n = e.target.closest('.clip');
    if (!n || pinching || cb.multi()) return;
    const c = clipById(S.p, n.dataset.id);
    if (!c) return;
    const handle = e.target.dataset && e.target.dataset.h;
    const sel = S.sel === c.id;
    if (e.pointerType === 'touch' && !sel) return; // касание невыбранного клипа — это прокрутка/тап
    if (!sel) cb.onSelect(c.id, true);
    if (cb.locked(c)) { cb.onLocked(); return; }
    gesture(e, c, n, handle);
  });

  const tip = $('dragTip');
  let guide = null, lastSnap = null;
  function showGuide(tm, label) {
    if (tm == null) { if (guide) guide.style.display = 'none'; ph.classList.remove('snap'); lastSnap = null; return; }
    if (!guide || !guide.isConnected) { guide = document.createElement('div'); guide.className = 'guide'; stage.appendChild(guide); }
    guide.style.display = ''; guide.style.left = X(tm) + 'px'; guide.style.height = stage.style.height;
    ph.classList.toggle('snap', Math.abs(tm - S.playhead) < 1e-6);
    if (lastSnap !== tm) { lastSnap = tm; try { navigator.vibrate && navigator.vibrate(8); } catch (e) {} }
  }
  function showTip(text) { tip.textContent = text; tip.classList.add('on'); }
  const hideTip = () => { tip.classList.remove('on'); showGuide(null); };

  stage.addEventListener('pointermove', (e) => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 8) lpCancel(); });
  for (const ev of ['pointerup', 'pointercancel']) stage.addEventListener(ev, lpCancel);
  sc.addEventListener('scroll', lpCancel, { passive: true });

  function gesture(e, c, n, handle) {
    n.setPointerCapture(e.pointerId);
    const before = snapshot(S.p), x0 = e.clientX, s0 = sc.scrollLeft;
    const at0 = c.at;
    const sb = handle ? trimBounds(S.p, c, S.sources.get(c.src).buffer.duration) : null;
    let lx = x0, ly = e.clientY, moved = false, loop = 0, dead = false, snapT = null;
    const upd = () => {
      if (pinching) return;
      const dt = ((lx - x0) + (sc.scrollLeft - s0)) / S.pps;
      if (handle) {
        if (S.settings.snap) {
          const r0 = rate(c), d0 = (sb.en - sb.st) / r0;
          const edge = (handle === 'l' ? sb.at : sb.at + d0) + dt;
          const q = nearestSnap(snapPoints(S.p, c, S.playhead, [edge]), edge, SNAP_PX / S.pps);
          if (q != null) { dt += q - edge; snapT = q; } else snapT = null;
        }
        trimClip(c, handle, dt, sb);
        redrawWave(c);
        showGuide(snapT);
        showTip(tr_(handle === 'l' ? 'Начало ' : 'Конец ') + fmt(handle === 'l' ? c.at : c.at + dur(c)) + tr_(' · длина ') + fmt(dur(c)));
      } else {
        const top = stage.getBoundingClientRect().top;
        const ri = clamp(Math.floor((ly - top) / rowH), 0, nTr() - 1);
        const tr = S.p.tracks[ri];
        const trId = tr && !tr.lock ? tr.id : c.tr;
        const out = {};
        c.at = placeClip(S.p, c, trId, at0 + dt, { snap: S.settings.snap, pps: S.pps, playhead: S.playhead, out });
        c.tr = trId;
        showGuide(out.t);
        showTip(fmt(c.at) + ' – ' + fmt(c.at + dur(c)));
      }
      layoutClip(c);
    };
    const edge = () => {
      if (dead) return;
      const r = sc.getBoundingClientRect();
      if (moved) {
        if (lx > r.right - 36) sc.scrollLeft += 9;
        else if (lx < r.left + 36) sc.scrollLeft -= 9;
        upd();
      }
      loop = requestAnimationFrame(edge);
    };
    const mv = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      lx = ev.clientX; ly = ev.clientY;
      if (!moved && Math.hypot(lx - x0, ly - e.clientY) > 4) moved = true;
      if (moved) { ev.preventDefault(); upd(); }
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      dead = true; cancelAnimationFrame(loop); hideTip();
      n.removeEventListener('pointermove', mv); n.removeEventListener('pointerup', up); n.removeEventListener('pointercancel', up);
      if (moved) {
        justDragged = true; setTimeout(() => { justDragged = false; }, 50);
        cb.onChange(handle ? 'Обрезка' : 'Перемещение', before);
      }
    };
    n.addEventListener('pointermove', mv); n.addEventListener('pointerup', up); n.addEventListener('pointercancel', up);
    loop = requestAnimationFrame(edge);
  }

  new ResizeObserver(() => { if (S.p) { render(); setPlayhead(S.playhead); } }).observe(tbody);

  return { render, layout, layoutClip, markSel, setPlayhead, setPps, tick, redrawWave, drawOverview, waves };
}
