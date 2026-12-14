import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';

const mk = () => {
  const p = M.newProject('t');
  const [t1, t2] = p.tracks;
  return { p, t1, t2 };
};
const add = (p, tr, at, d) => { const c = M.newClip('a', d, tr.id, at); p.clips.push(c); return c; };
const ok = (p) => {
  for (const t of p.tracks) {
    const a = M.clipsOn(p, t.id);
    for (let i = 1; i < a.length; i++) assert.ok(a[i].at >= a[i - 1].at + M.dur(a[i - 1]) - 1e-6, 'нет перекрытий');
  }
};

test('вставка в середину клипа разрезает и сдвигает хвост', () => {
  const { p, t1 } = mk();
  const a = add(p, t1, 0, 10);
  const n = M.newClip('b', 4, t1.id);
  M.insertAt(p, t1.id, 3, [n]);
  const on = M.clipsOn(p, t1.id);
  assert.equal(on.length, 3);
  assert.deepEqual(on.map((c) => +c.at.toFixed(3)), [0, 3, 7]);
  assert.equal(M.total(p), 14);
  assert.equal(a.at, 0);
  ok(p);
});

test('вставка не трогает другую дорожку', () => {
  const { p, t1, t2 } = mk();
  add(p, t1, 0, 10);
  const o = add(p, t2, 5, 3);
  M.insertAt(p, t1.id, 2, [M.newClip('b', 4, t1.id)]);
  assert.equal(o.at, 5);
});

test('разрез по курсору и границы MINLEN', () => {
  const { p, t1 } = mk();
  const c = add(p, t1, 2, 6);
  assert.equal(M.findSplitTarget(p, 2.01, null, t1.id), null);
  const f = M.findSplitTarget(p, 5, null, t1.id);
  assert.equal(f.id, c.id);
  const { a, b } = M.splitAt(p, f, 5);
  assert.equal(M.dur(a), 3); assert.equal(M.dur(b), 3); assert.equal(b.at, 5);
  assert.equal(p.clips.length, 2);
});

test('удаление со сдвигом и без', () => {
  const { p, t1 } = mk();
  const a = add(p, t1, 0, 4), b = add(p, t1, 4, 4);
  M.deleteClip(p, a.id, true);
  assert.equal(b.at, 0);
  const c = add(p, t1, 4, 4);
  M.deleteClip(p, b.id, false);
  assert.equal(c.at, 4);
});

test('размещение: нет перекрытий, ближайшее свободное место, привязка', () => {
  const { p, t1, t2 } = mk();
  const a = add(p, t1, 0, 4), b = add(p, t1, 6, 4);
  const m = add(p, t2, 0, 2);
  // хотим поставить m на t1 в 3 — занято, ближайшее свободное: 4..6 не влезает (2 влезает ровно) -> 4
  const x = M.placeClip(p, m, t1.id, 3, { snap: false });
  assert.equal(x, 4);
  // привязка к краю соседа (допуск 9/pps)
  const y = M.placeClip(p, m, t2.id, 3.99, { snap: true, pps: 100, playhead: 50 });
  assert.ok(Math.abs(y - 4) < 1e-9);
  // нельзя уйти в минус
  assert.equal(M.placeClip(p, m, t2.id, -5, { snap: false }), 0);
  m.at = x; m.tr = t1.id; ok(p); assert.ok(a && b);
});

test('обрезка не заходит на соседей и за исходник', () => {
  const { p, t1 } = mk();
  const a = add(p, t1, 0, 4);
  const c = add(p, t1, 6, 4); c.start = 2; c.end = 6; // источник 10 с
  const b = M.trimBounds(p, c, 10);
  M.trimClip(c, 'l', -100, b);
  assert.equal(c.at, 4); assert.equal(c.start, 0); // ограничено соседом (4) и началом исходника
  const b2 = M.trimBounds(p, a, 10);
  M.trimClip(a, 'r', 100, b2);
  assert.equal(M.dur(a), 4 + 0); // дальше сосед на 4
  M.trimClip(a, 'r', -100, b2);
  assert.ok(M.dur(a) >= M.MINLEN - 1e-9);
});

test('история: отмена, возврат, склейка по ключу, прыжок', () => {
  const { p, t1 } = mk();
  const h = new M.History();
  const c = add(p, t1, 0, 4);
  h.commit(p, 'гр', () => { c.gain = 1.2; }, 'g');
  h.commit(p, 'гр', () => { c.gain = 1.5; }, 'g');
  assert.equal(h.stack.length, 1, 'склеилось');
  h.commit(p, 'сдвиг', () => { c.at = 3; });
  assert.equal(h.stack.length, 2);
  h.undo(p);
  assert.equal(p.clips[0].at, 0); assert.equal(p.clips[0].gain, 1.5);
  h.undo(p);
  assert.equal(p.clips[0].gain, 1);
  h.redo(p); h.redo(p);
  assert.equal(p.clips[0].at, 3);
  h.jump(p, 0);
  assert.equal(p.clips[0].at, 0); assert.equal(p.clips[0].gain, 1);
  h.commit(p, 'новое', () => { p.clips[0].fi = 1; });
  assert.equal(h.canRedo, false, 'ветка отброшена');
});

test('record сохраняет «живое» перетаскивание', () => {
  const { p, t1 } = mk();
  const h = new M.History();
  const c = add(p, t1, 1, 2);
  const before = M.snapshot(p);
  c.at = 5;
  assert.equal(h.record(p, 'перенос', before), true);
  assert.equal(h.record(p, 'ничего', M.snapshot(p)), false);
  h.undo(p);
  assert.equal(p.clips[0].at, 1);
});

test('дорожки и маркеры', () => {
  const { p, t1 } = mk();
  add(p, t1, 0, 2);
  while (M.addTrack(p));
  assert.equal(p.tracks.length, M.MAX_TRACKS);
  assert.equal(M.removeTrack(p, t1.id), true);
  assert.equal(p.clips.length, 0);
  assert.equal(M.toggleMarker(p, 3), true);
  assert.equal(M.toggleMarker(p, 3.05), false);
  const q = M.newProject('x'); q.tracks.length = 1;
  assert.equal(M.removeTrack(q, q.tracks[0].id), false);
});

test('дублирование ставит копию следом со сдвигом', () => {
  const { p, t1 } = mk();
  const a = add(p, t1, 0, 3), b = add(p, t1, 3, 3);
  const d = M.duplicateClip(p, a.id);
  assert.equal(d.at, 3); assert.equal(b.at, 6);
  ok(p);
});

test('скорость: длительность, разрез и сдвиг хвоста', () => {
  const { p, t1 } = mk();
  const a = add(p, t1, 0, 10), b = add(p, t1, 10, 4);
  M.setRate(p, a, 2);
  assert.equal(M.dur(a), 5); assert.equal(b.at, 5);
  const { a: l, b: r } = M.splitAt(p, a, 2);
  assert.equal(l.end, 4); assert.equal(r.start, 4); assert.equal(M.dur(l), 2); assert.equal(M.dur(r), 3);
  const bd = M.trimBounds(p, r, 10);
  M.trimClip(r, 'r', -1, bd);
  assert.equal(r.end, 8); assert.equal(M.dur(r), 2);
});

test('огибающая: интерполяция, копирование при разрезе', () => {
  const { p, t1 } = mk();
  const c = add(p, t1, 0, 10);
  c.env = [[2, 0.5], [6, 1.5]];
  assert.equal(M.envAt(c, 0), 0.5); assert.equal(M.envAt(c, 4), 1); assert.equal(M.envAt(c, 9), 1.5);
  const { a, b } = M.splitAt(p, c, 5);
  a.env[0][1] = 0; assert.equal(b.env[0][1], 0.5, 'копии независимы');
  assert.equal(M.envAt({}, 3), 1);
});

test('перенос клипа прилипает к маркеру (началом и концом)', () => {
  const { p, t1 } = mk();
  const c = add(p, t1, 0, 2);
  p.markers.push(5);
  assert.equal(M.placeClip(p, c, t1.id, 5.08, { snap: true, pps: 100, playhead: 50 }), 5);
  assert.equal(+M.placeClip(p, c, t1.id, 3.05, { snap: true, pps: 100, playhead: 50 }).toFixed(3), 3);
  const out = {}; M.placeClip(p, c, t1.id, 5.05, { snap: true, pps: 100, playhead: 50, out });
  assert.equal(out.t, 5);
});

test('паузы: находим и вырезаем, хвост сдвигается', () => {
  const bps = 100, amp = new Float32Array(1000).fill(0.0001);
  for (let i = 100; i < 300; i++) amp[i] = 0.5;      // звук 1–3 с
  for (let i = 600; i < 700; i++) amp[i] = 0.5;      // звук 6–7 с
  const segs = M.nonSilent(amp, bps, 0, 10, -40, 0.5, 0.1);
  assert.equal(segs.length, 2);
  assert.ok(Math.abs(segs[0][0] - 0.9) < 0.02 && Math.abs(segs[0][1] - 3.1) < 0.02);
  const { p, t1 } = mk();
  const c = add(p, t1, 0, 10), tail = add(p, t1, 10, 2);
  const parts = M.cutSilence(p, c, segs);
  assert.equal(parts.length, 2);
  const total = segs.reduce((s, [a, b]) => s + b - a, 0);
  assert.ok(Math.abs(tail.at - total) < 1e-6);
  assert.ok(Math.abs(parts[1].at - (segs[0][1] - segs[0][0])) < 1e-6);
  assert.equal(M.nonSilent(new Float32Array(100), 100, 0, 1, -40, 0.2).length, 0);
});

test('сетка: клип прилипает к доле, выключенная сетка не влияет', () => {
  const { p, t1 } = mk();
  const c = add(p, t1, 0, 1);
  p.grid = { on: true, bpm: 120, off: 0, beats: 4 }; // доля = 0.5 с
  assert.equal(M.placeClip(p, c, t1.id, 2.03, { snap: true, pps: 100, playhead: 90 }), 2);
  assert.equal(+M.placeClip(p, c, t1.id, 2.97, { snap: true, pps: 100, playhead: 90 }).toFixed(3), 3);
  p.grid.on = false;
  assert.equal(M.placeClip(p, c, t1.id, 2.03, { snap: true, pps: 100, playhead: 90 }), 2.03);
  assert.deepEqual(M.gridPoints(p, [1]), []);
});
test('интерполяция автоматизации и снимок хранит сетку', () => {
  assert.equal(M.interp([[0, 0], [10, 2]], 5), 1);
  assert.equal(M.interp([], 3), 1);
  const { p } = mk(); p.grid = { on: true, bpm: 100 };
  const s = M.snapshot(p); p.grid.bpm = 90; M.applySnapshot(p, s);
  assert.equal(p.grid.bpm, 100);
});

test('точная обрезка и вырезание по времени', () => {
  const { p, t1 } = mk();
  const c = add(p, t1, 0, 10), tail = add(p, t1, 10, 2);
  M.keepRange(p, c, 2, 7, true);
  assert.equal(c.start, 2); assert.equal(c.end, 7); assert.equal(tail.at, 5);
  const q = mk(); const d = add(q.p, q.t1, 0, 10), tl = add(q.p, q.t1, 10, 2);
  const [L, R] = M.removeRange(q.p, d, 3, 5, true);
  assert.equal(M.dur(L), 3); assert.equal(R.start, 5); assert.equal(R.at, 3); assert.equal(M.dur(R), 5);
  assert.equal(tl.at, 8); assert.equal(q.p.clips.length, 3);
  const w = mk(); const e = add(w.p, w.t1, 0, 10); e.rate = 2;       // скорость ×2: клип 5 с
  M.keepRange(w.p, e, 1, 3, false);
  assert.equal(e.start, 2); assert.equal(e.end, 6); assert.equal(M.dur(e), 2);
});

test('вставка тишины: клип делится, правая часть и маркеры сдвигаются', () => {
  const p = M.newProject(); const tr = p.tracks[0].id;
  const c = M.newClip('s', 10, tr, 0); p.clips.push(c); p.markers.push(2, 8);
  M.insertGap(p, 4, 3);
  const cs = M.clipsOn(p, tr);
  assert.equal(cs.length, 2);
  assert.equal(cs[0].at, 0); assert.equal(M.dur(cs[0]), 4);
  assert.equal(cs[1].at, 7); assert.equal(M.total(p), 13);
  assert.deepEqual(p.markers, [2, 11]);
});
