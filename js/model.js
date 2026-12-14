/* Модель проекта: чистые функции без DOM. Все правки клипов проходят через History. */
import { uid, clamp } from './util.js';

export const EPS = 1e-3, MINLEN = 0.05, MAX_TRACKS = 6;
export const rate = (c) => c.rate || 1;
export const dur = (c) => (c.end - c.start) / (c.rate || 1);
export const total = (p) => p.clips.reduce((m, c) => Math.max(m, c.at + dur(c)), 0);

export const newTrack = (name) => ({ id: uid('t'), name, mute: false, solo: false, vol: 1, lock: false });
export function newProject(name = 'Проект') {
  return { id: uid('p'), name, created: Date.now(), updated: Date.now(),
    tracks: [newTrack('Дорожка 1'), newTrack('Дорожка 2')], clips: [], markers: [], assets: {} };
}
export const newClip = (src, duration, trId, at = 0) =>
  ({ id: uid('c'), src, start: 0, end: duration, at, tr: trId, gain: 1, fi: 0, fo: 0 });

/* Огибающая громкости: точки [время в источнике, множитель], линейная интерполяция. */
export function interp(e, s) {
  if (!e || !e.length) return 1;
  if (s <= e[0][0]) return e[0][1];
  for (let i = 1; i < e.length; i++) {
    if (s <= e[i][0]) { const [a, va] = e[i - 1], [b, vb] = e[i]; return b === a ? vb : va + (vb - va) * (s - a) / (b - a); }
  }
  return e[e.length - 1][1];
}
export const envAt = (c, s) => interp(c.env, s);
export const copyEnv = (c) => (c.env ? c.env.map((q) => [q[0], q[1]]) : undefined);

export const clipById = (p, id) => p.clips.find((c) => c.id === id);
export const trackById = (p, id) => p.tracks.find((t) => t.id === id);
export const clipsOn = (p, trId) => p.clips.filter((c) => c.tr === trId).sort((a, b) => a.at - b.at);
export const trackEnd = (p, trId) => p.clips.reduce((m, c) => (c.tr === trId ? Math.max(m, c.at + dur(c)) : m), 0);

export function splitClip(c, off) {
  return [
    { ...c, id: uid('c'), end: c.start + off * rate(c), fo: 0, env: copyEnv(c) },
    { ...c, id: uid('c'), start: c.start + off * rate(c), at: c.at + off, fi: 0, env: copyEnv(c) },
  ];
}

/* Вставка: клип под курсором разрезается, всё правее на этой дорожке сдвигается. */
export function insertAt(p, trId, t, news) {
  const inside = p.clips.find((c) => c.tr === trId && t > c.at + EPS && t < c.at + dur(c) - EPS);
  if (inside) {
    const [a, b] = splitClip(inside, t - inside.at);
    p.clips.splice(p.clips.indexOf(inside), 1, a, b);
  }
  const D = news.reduce((s, n) => s + dur(n), 0);
  for (const c of p.clips) if (c.tr === trId && c.at >= t - EPS) c.at += D;
  let x = t;
  for (const n of news) { n.tr = trId; n.at = x; x += dur(n); }
  p.clips.push(...news);
  return news;
}

export function findSplitTarget(p, t, prefId, prefTr) {
  const cand = p.clips.filter((c) => t > c.at + MINLEN && t < c.at + dur(c) - MINLEN);
  return cand.find((c) => c.id === prefId) || cand.find((c) => c.tr === prefTr) || cand[0] || null;
}
export function splitAt(p, c, t) {
  const [a, b] = splitClip(c, t - c.at);
  p.clips.splice(p.clips.indexOf(c), 1, a, b);
  return { a, b };
}

export function deleteClip(p, id, ripple = true) {
  const c = clipById(p, id);
  if (!c) return null;
  const d = dur(c);
  p.clips = p.clips.filter((x) => x !== c);
  if (ripple) for (const x of p.clips) if (x.tr === c.tr && x.at >= c.at + d - EPS) x.at -= d;
  return c;
}

export function duplicateClip(p, id) {
  const c = clipById(p, id);
  if (!c) return null;
  const n = { ...c, id: uid('c'), env: copyEnv(c) };
  insertAt(p, c.tr, c.at + dur(c), [n]);
  return n;
}

/* Ближайшее свободное место на дорожке с привязкой к краям клипов, маркерам и курсору. */
export const SNAP_PX = 12;
/* Сетка ритма: p.grid = { on, bpm, off, beats, metro }. Ближайшие к моментам times узлы сетки. */
export const gridOn = (p) => !!(p.grid && p.grid.on && p.grid.bpm > 0);
export function gridPoints(p, times) {
  if (!gridOn(p)) return [];
  const beat = 60 / p.grid.bpm, off = p.grid.off || 0, out = [];
  for (const t of times) { const k = Math.round((t - off) / beat); out.push(Math.max(0, off + k * beat)); }
  return out;
}
export function snapPoints(p, c, playhead, times = []) {
  const pts = [playhead, 0, ...p.markers, ...gridPoints(p, times)];
  for (const o of p.clips) if (o !== c) pts.push(o.at, o.at + dur(o));
  return pts;
}
export function nearestSnap(pts, t, tol) {
  let best = null, bd = tol;
  for (const q of pts) { const dd = Math.abs(q - t); if (dd < bd) { bd = dd; best = q; } }
  return best;
}

/* Ближайшее свободное место на дорожке. Привязка к курсору (в первую очередь), краям клипов и маркерам.
   out.t — время точки привязки, если клип к ней прилип. */
export function placeClip(p, c, trId, want, { snap = true, pps = 80, playhead = 0, out = null } = {}) {
  const d = dur(c);
  const others = p.clips.filter((o) => o !== c && o.tr === trId);
  let snapT = null;
  if (snap) {
    const pts = snapPoints(p, c, playhead, [want, want + d]);
    let best = want, bd = SNAP_PX / pps;
    for (const q of pts) for (const cand of [q, q - d]) {
      const dd = Math.abs(cand - want);
      if (dd < bd) { bd = dd; best = cand; snapT = q; }
    }
    want = best;
  }
  want = Math.max(0, want);
  const free = (x) => x >= -EPS && others.every((o) => x >= o.at + dur(o) - EPS || x + d <= o.at + EPS);
  if (free(want)) { if (out) out.t = snapT; return want; }
  if (out) out.t = null;
  const cands = [0];
  for (const o of others) cands.push(o.at + dur(o), Math.max(0, o.at - d));
  let pos = want, bestD = Infinity;
  for (const x of cands) if (free(x) && Math.abs(x - want) < bestD) { bestD = Math.abs(x - want); pos = x; }
  return pos;
}

/* Обрезка краёв: границы соседей и длины исходника. */
export function trimBounds(p, c, srcDur) {
  const d0 = dur(c);
  let prevEnd = 0, nextAt = Infinity;
  for (const o of p.clips) {
    if (o === c || o.tr !== c.tr) continue;
    const oe = o.at + dur(o);
    if (oe <= c.at + EPS) prevEnd = Math.max(prevEnd, oe);
    if (o.at >= c.at + d0 - EPS) nextAt = Math.min(nextAt, o.at);
  }
  return { prevEnd, nextAt, srcDur, st: c.start, en: c.end, at: c.at };
}
export function trimClip(c, side, dt, b) {
  const r = rate(c), d0 = (b.en - b.st) / r;
  if (side === 'l') {
    dt = clamp(dt, -Math.min(b.st / r, b.at - b.prevEnd), d0 - MINLEN);
    c.start = b.st + dt * r; c.at = b.at + dt;
  } else {
    dt = clamp(dt, -(d0 - MINLEN), Math.min((b.srcDur - b.en) / r, b.nextAt - (b.at + d0)));
    c.end = b.en + dt * r;
  }
}

/* Скорость: длительность клипа меняется, всё правее на дорожке сдвигается. Высота тона меняется вместе со скоростью. */
export function setRate(p, c, r) {
  const old = dur(c);
  c.rate = clamp(r, 0.25, 4);
  const diff = dur(c) - old;
  for (const x of p.clips) if (x !== c && x.tr === c.tr && x.at >= c.at + old - EPS) x.at += diff;
}

/* Поиск пауз по пикам. Возвращает куски источника, которые нужно оставить: [[начало, конец], ...] (секунды источника). */
export function nonSilent(amp, bps, start, end, thrDb, minLen, pad = 0.05) {
  const thr = Math.pow(10, thrDb / 20);
  const i0 = Math.max(0, Math.floor(start * bps)), i1 = Math.min(amp.length, Math.ceil(end * bps));
  const minRun = Math.max(1, Math.round(minLen * bps));
  const raw = [];
  let s = i0, i = i0;
  while (i < i1) {
    if (amp[i] >= thr) { i++; continue; }
    let j = i;
    while (j < i1 && amp[j] < thr) j++;
    if (j - i >= minRun) { if (i > s) raw.push([s, i]); s = j; }
    i = j;
  }
  if (i1 > s) raw.push([s, i1]);
  const out = [];
  for (const [a, b] of raw) {
    const x = Math.max(start, a / bps - pad), y = Math.min(end, b / bps + pad);
    if (out.length && x <= out[out.length - 1][1] + 1e-6) out[out.length - 1][1] = Math.max(out[out.length - 1][1], y);
    else out.push([x, y]);
  }
  return out;
}

/* Заменяет клип набором кусков без пауз; хвост дорожки сдвигается. */
export function cutSilence(p, c, segs) {
  const r = rate(c), old = dur(c);
  if (!segs.length) return null;
  const parts = [];
  let at = c.at;
  segs.forEach(([a, b], k) => {
    const n = { ...c, id: uid('c'), start: a, end: b, at, fi: k === 0 ? c.fi : 0, fo: k === segs.length - 1 ? c.fo : 0, env: copyEnv(c) };
    parts.push(n); at += (b - a) / r;
  });
  const delta = at - (c.at + old);
  for (const x of p.clips) if (x !== c && x.tr === c.tr && x.at >= c.at + old - EPS) x.at += delta;
  const i = p.clips.indexOf(c);
  p.clips.splice(i, 1, ...parts);
  return parts;
}

/* Оставить только участок [a,b] клипа (секунды на таймлайне от начала клипа). */
export function keepRange(p, c, a, b, ripple = true) {
  const r = rate(c), old = dur(c);
  a = clamp(a, 0, old - MINLEN); b = clamp(b, a + MINLEN, old);
  const st = c.start;
  c.start = st + a * r; c.end = st + b * r;
  const diff = dur(c) - old;
  if (ripple) for (const x of p.clips) if (x !== c && x.tr === c.tr && x.at >= c.at + old - EPS) x.at += diff;
  return c;
}
/* Вырезать участок [a,b]: остаются левая и правая части, правая подтягивается. Возвращает [левая|null, правая|null]. */
export function removeRange(p, c, a, b, ripple = true) {
  const r = rate(c), old = dur(c);
  a = clamp(a, 0, old); b = clamp(b, a, old);
  const L = a > MINLEN / 2 ? { ...c, id: uid('c'), end: c.start + a * r, fo: 0, env: copyEnv(c) } : null;
  const R = old - b > MINLEN / 2 ? { ...c, id: uid('c'), start: c.start + b * r, at: c.at + a, fi: 0, env: copyEnv(c) } : null;
  const parts = [L, R].filter(Boolean);
  const cut = b - a;
  if (ripple) for (const x of p.clips) if (x !== c && x.tr === c.tr && x.at >= c.at + old - EPS) x.at -= cut;
  const i = p.clips.indexOf(c);
  p.clips.splice(i, 1, ...parts);
  return [L, R];
}

/* Вставить тишину длиной len в момент t: клипы под курсором разрезаются, всё правее сдвигается. */
export function insertGap(p, t, len) {
  for (const c of [...p.clips]) if (t > c.at + MINLEN && t < c.at + dur(c) - MINLEN) splitAt(p, c, t);
  for (const c of p.clips) if (c.at >= t - EPS) c.at += len;
  for (let i = 0; i < p.markers.length; i++) if (p.markers[i] >= t - EPS) p.markers[i] += len;
}

export function addTrack(p) {
  if (p.tracks.length >= MAX_TRACKS) return null;
  const t = newTrack('Дорожка ' + (p.tracks.length + 1));
  p.tracks.push(t);
  return t;
}
export function removeTrack(p, id) {
  if (p.tracks.length <= 1) return false;
  p.tracks = p.tracks.filter((t) => t.id !== id);
  p.clips = p.clips.filter((c) => c.tr !== id);
  return true;
}
export function toggleMarker(p, t) {
  const i = p.markers.findIndex((m) => Math.abs(m - t) < 0.15);
  if (i >= 0) p.markers.splice(i, 1);
  else { p.markers.push(t); p.markers.sort((a, b) => a - b); }
  return i < 0;
}

/* ---------- история: снимок изменяемой части проекта до и после каждого действия ---------- */
export const snapshot = (p) => JSON.stringify({ clips: p.clips, tracks: p.tracks, markers: p.markers, grid: p.grid });
export function applySnapshot(p, js) {
  const o = JSON.parse(js);
  p.clips = o.clips; p.tracks = o.tracks; p.markers = o.markers;
  if (o.grid) p.grid = o.grid; else delete p.grid;
}

export class History {
  constructor(limit = 200) { this.stack = []; this.idx = 0; this.limit = limit; }
  reset() { this.stack = []; this.idx = 0; }
  get canUndo() { return this.idx > 0; }
  get canRedo() { return this.idx < this.stack.length; }

  /* Выполнить действие и записать его. key объединяет подряд идущие правки (ползунок). */
  commit(p, label, fn, key) {
    const before = snapshot(p);
    const r = fn();
    this.record(p, label, before, key);
    return r;
  }
  /* Записать уже сделанные «вживую» изменения (перетаскивание). */
  record(p, label, before, key) {
    const after = snapshot(p);
    if (before === after) return false;
    this.stack.length = this.idx;
    const last = this.stack[this.idx - 1], now = Date.now();
    if (key && last && last.key === key && now - last.t < 1500) { last.after = after; last.t = now; }
    else {
      this.stack.push({ label, before, after, key, t: now });
      this.idx++;
      if (this.stack.length > this.limit) { this.stack.shift(); this.idx--; }
    }
    return true;
  }
  undo(p) {
    if (!this.canUndo) return null;
    const e = this.stack[--this.idx];
    applySnapshot(p, e.before);
    return e;
  }
  redo(p) {
    if (!this.canRedo) return null;
    const e = this.stack[this.idx++];
    applySnapshot(p, e.after);
    return e;
  }
  jump(p, target) {
    while (this.idx > target) this.undo(p);
    while (this.idx < target) this.redo(p);
  }
}
