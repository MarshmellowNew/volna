/* Контроллер: состояние, действия, проекты, экспорт. Каждое изменение идёт через commit → история + автосохранение. */
import { $, clamp, uid, fmt, fmtSec, fmtBytes, debounce, esc } from './util.js';
import * as M from './model.js';
import * as E from './engine.js';
import * as DB from './store.js';
import { retune } from './stretch.js';
import { denoise } from './denoise.js';
import { spectrogram } from './spectro.js';
import * as X from './fx.js';
import { encodeFlac } from './flac.js';
import * as TG from './tags.js';
import { opusSupported, encodeOpus } from './opus.js';
let OPUS_OK = false;
opusSupported().then((v) => { OPUS_OK = v; });
import { createTimeline } from './timeline.js';
import { createHome } from './home.js';
import { createPhoto } from './photo.js';
import { createVideo } from './video.js';
import { t as tt, initLang, translateDom, LANG } from './i18n.js';
import { tourDlg, ic, hydrate, renderBar, toast, busy, openSheet, closeSheet, sheetOpen, slider, seg, toggleRow, button, confirmDlg, promptDlg } from './ui.js';

const S = { multi: new Set(), multiMode: false, p: null, sources: new Map(), sel: null, cur: null, playhead: 0, pps: 60, clip: null,
  settings: { snap: true, ripple: true, overview: true, loop: false, limiter: true, loud: 'off', lang: 'auto', fmt: 'mp3', kbps: 192, okbps: 128, norm: false } };
const hist = new M.History();
let tl = null, saveWarned = false;

try { Object.assign(S.settings, JSON.parse(localStorage.getItem('volna.settings') || '{}')); } catch (e) {}
const saveSettings = () => { try { localStorage.setItem('volna.settings', JSON.stringify(S.settings)); } catch (e) {} };

const selClip = () => (S.sel ? M.clipById(S.p, S.sel) : null);
const curTrack = () => M.trackById(S.p, S.cur) || S.p.tracks[0];
const locked = (c) => { const t = M.trackById(S.p, c.tr); return !!(t && t.lock); };

/* ---------- сохранение ---------- */
const save = debounce(() => {
  if (!S.p) return;
  S.p.updated = Date.now();
  DB.putProject(JSON.parse(JSON.stringify(S.p))).catch(() => {
    if (!saveWarned) { saveWarned = true; toast('Автосохранение недоступно в этом режиме'); }
  });
}, 300);
window.addEventListener('beforeunload', (e) => { save.flush(); if (S.p && S.p.clips.length && !DB.available) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('visibilitychange', () => { if (document.hidden) save.flush(); });
window.addEventListener('pagehide', () => save.flush());
document.addEventListener('freeze', () => save.flush());
window.addEventListener('blur', () => save.flush());

/* ---------- изменение проекта ---------- */
function afterChange() {
  fixSel();
  save();
  refresh();
  if (E.isPlaying()) E.play(S.p, S.sources, S.playhead);
}
function commit(label, fn, key) {
  const r = hist.commit(S.p, label, fn, key);
  afterChange();
  return r;
}
function fixSel() {
  if (S.sel && !M.clipById(S.p, S.sel)) S.sel = null;
  for (const id of [...S.multi]) if (!M.clipById(S.p, id)) S.multi.delete(id);
  if (!M.trackById(S.p, S.cur)) S.cur = S.p.tracks[0].id;
}
function refresh() {
  tl.render();
  tl.setPlayhead(S.playhead);
  updateUi();
}
function updateUi() {
  const T = M.total(S.p);
  $('tTot').textContent = fmt(T);
  $('tNow').textContent = fmt(S.playhead);
  $('pName').textContent = S.p.name;
  $('bUndo').disabled = !hist.canUndo;
  $('bRedo').disabled = !hist.canRedo;
  $('ovWrap').classList.toggle('off', !S.settings.overview);
  setPlayIcon();
  buildBar();
}
function setPlayIcon() { $('bPlay').innerHTML = ic(E.isPlaying() ? 'pause' : 'play', '') .replace('#i-', '#i-').replace(/#i-(\w+)/, '#i-$1-k'); $('bPlay').setAttribute('aria-label', tt(E.isPlaying() ? 'Пауза' : 'Играть')); }

/* ---------- позиция и воспроизведение ---------- */
function seek(t, scroll = true) {
  S.playhead = clamp(t, 0, M.total(S.p));
  if (scroll) tl.setPlayhead(S.playhead);
  $('tNow').textContent = fmt(S.playhead);
  if (E.isPlaying()) E.play(S.p, S.sources, S.playhead);
}
let loopId = 0;
async function play() {
  if (!S.p.clips.length) { toast('Сначала добавьте аудио'); return; }
  await E.resume();
  const T = M.total(S.p);
  if (S.playhead >= T - 0.02) { S.playhead = 0; tl.setPlayhead(0); }
  E.play(S.p, S.sources, S.playhead);
  setPlayIcon();
  cancelAnimationFrame(loopId);
  const step = () => {
    if (!E.isPlaying()) return;
    const pos = E.position(), T2 = M.total(S.p);
    if (pos >= T2 && S.settings.loop) { S.playhead = 0; E.play(S.p, S.sources, 0); loopId = requestAnimationFrame(step); return; }
    if (pos >= T2) { pause(); S.playhead = T2; tl.setPlayhead(T2); updateUi(); return; }
    S.playhead = pos;
    tl.setPlayhead(pos);
    $('tNow').textContent = fmt(pos);
    $('meter').firstElementChild.style.width = Math.min(100, E.level() * 100) + '%';
    loopId = requestAnimationFrame(step);
  };
  loopId = requestAnimationFrame(step);
}
function pause() {
  E.stop(); cancelAnimationFrame(loopId);
  $('meter').firstElementChild.style.width = '0';
  setPlayIcon();
}
const toggle = () => (E.isPlaying() ? pause() : play());

/* ---------- действия ---------- */
function guard(c) { if (c && locked(c)) { toast('Дорожка заблокирована'); return false; } return true; }
const undo = () => { const e = hist.undo(S.p); if (e) { afterChange(); toast('Отменено: ' + e.label, 'Вернуть', redo); } };
const redo = () => { const e = hist.redo(S.p); if (e) { afterChange(); toast('Возвращено: ' + e.label); } };

function split() {
  const c = M.findSplitTarget(S.p, S.playhead, S.sel, S.cur);
  if (!c) { toast('Поставьте курсор внутрь клипа'); return; }
  if (!guard(c)) return;
  let res;
  commit('Разрез', () => { res = M.splitAt(S.p, c, S.playhead); });
  S.sel = res.b.id; S.cur = res.b.tr; tl.markSel(); updateUi();
}
function del() {
  const c = selClip();
  if (!c || !guard(c)) return;
  const name = (S.sources.get(c.src) || {}).name || 'клип';
  commit('Удаление', () => { M.deleteClip(S.p, c.id, S.settings.ripple); });
  S.sel = null; updateUi();
  toast('Удалено: ' + name, 'Вернуть', undo);
}
function copy() { const c = selClip(); if (c) { S.clip = { ...c }; toast('Скопировано'); updateUi(); } }
function paste() {
  if (!S.clip) return;
  const t = curTrack();
  if (t.lock) { toast('Дорожка заблокирована'); return; }
  const n = { ...S.clip, id: uid('c'), env: M.copyEnv(S.clip) };
  commit('Вставка', () => { M.insertAt(S.p, t.id, S.playhead, [n]); });
  S.sel = n.id; updateUi();
}
function dup() {
  const c = selClip();
  if (!c || !guard(c)) return;
  let n; commit('Дубликат', () => { n = M.duplicateClip(S.p, c.id); });
  S.sel = n.id; updateUi();
}
function alignToCursor() {
  const c = selClip();
  if (!c || !guard(c)) return;
  commit('К курсору', () => { c.at = M.placeClip(S.p, c, c.tr, S.playhead, { snap: false }); });
}
function marker() {
  let added;
  commit('Маркер', () => { added = M.toggleMarker(S.p, S.playhead); });
  toast(added ? 'Маркер добавлен' : 'Маркер удалён');
}
function addTrack() {
  const t = M.addTrack(S.p);
  if (!t) { toast('Максимум 6 дорожек'); return; }
  S.p.tracks.pop();
  commit('Новая дорожка', () => { S.p.tracks.push(t); });
  S.cur = t.id; refresh();
}
function jumpMarker(dir) {
  const m = S.p.markers.filter((x) => (dir > 0 ? x > S.playhead + 0.01 : x < S.playhead - 0.01));
  if (m.length) seek(dir > 0 ? m[0] : m[m.length - 1]);
}

/* ---------- панель инструментов ---------- */
function multiAct(fn) { const cs = [...S.multi].map((id) => M.clipById(S.p, id)).filter((c) => c && !locked(c)); if (!cs.length) { toast('Выберите клипы'); return; } fn(cs); }
function buildBar() {
  const c = selClip();
  const items = S.multiMode ? [
    { icon: 'check', label: 'Готово', fn: () => { S.multiMode = false; S.multi.clear(); $('stage').classList.remove('multi'); tl.markSel(); updateUi(); } },
    { icon: 'list', label: 'Все', fn: () => { S.p.clips.forEach((x) => S.multi.add(x.id)); tl.markSel(); updateUi(); } },
    { icon: 'vol', label: 'Громкость', fn: () => multiAct((cs) => openSheet('Громкость: ' + cs.length, (b) => {
      let snap = null;
      const s = slider({ label: 'Все выбранные', min: 0, max: 2, step: 0.01, value: cs[0].gain, fmt: (v) => Math.round(v * 100) + '%', onInput: (v) => cs.forEach((x) => { x.gain = v; tl.redrawWave(x); }) });
      const i = s.querySelector('input');
      i.addEventListener('pointerdown', () => { snap = M.snapshot(S.p); });
      i.addEventListener('change', () => { if (snap && hist.record(S.p, 'Громкость группы', snap)) afterChange(); });
      b.appendChild(s);
    }, null, { clear: true })) },
    { icon: 'fin', label: 'Затухание', fn: () => multiAct((cs) => { commit('Затухание группы', () => cs.forEach((x) => { x.fi = Math.min(0.5, M.dur(x) / 2); x.fo = Math.min(0.5, M.dur(x) / 2); })); toast('Затухание 0,5 с на краях'); }) },
    { icon: 'trash', label: 'Удалить', fn: () => multiAct((cs) => { commit('Удаление группы', () => cs.forEach((x) => M.deleteClip(S.p, x.id, false))); S.multi.clear(); updateUi(); toast('Удалено: ' + cs.length, 'Вернуть', undo); }) },
  ] : c ? [
    { icon: 'back', label: 'Назад', fn: () => { S.sel = null; tl.markSel(); updateUi(); } },
    { icon: 'cut', label: 'Разрезать', fn: split },
    { icon: 'range', label: 'Участок', fn: rangeSheet },
    { icon: 'vol', label: 'Громкость', fn: volSheet },
    { icon: 'fin', label: 'Затухание', fn: fadeSheet },
    { icon: 'env', label: 'Точки', fn: envSheet },
    { icon: 'gap', label: 'Паузы', fn: silenceSheet },
    { icon: 'speed', label: 'Скорость', fn: speedSheet },
    { icon: 'pitch', label: 'Тон и темп', fn: pitchSheet },
    { icon: 'denoise', label: 'Шумодав', fn: denoiseSheet },
    { icon: 'fx', label: 'Эффекты', fn: fxSheet },
    { icon: 'spark', label: 'Спектр', fn: spectroSheet },
    { icon: 'edit', label: 'Название', fn: renameClip },
    { icon: 'zin', label: 'Вписать', fn: () => fitRange(c.at, c.at + M.dur(c)) },
    { icon: 'rev', label: 'Реверс', fn: reverse },
    { icon: 'xfade', label: 'Кроссфейд', fn: crossSheet },
    { icon: 'align', label: 'К курсору', fn: alignToCursor },
    { icon: 'copy', label: 'Копировать', fn: copy },
    { icon: 'dup', label: 'Дубль', fn: dup },
    { icon: 'paste', label: 'Вставить', fn: paste, off: !S.clip },
    { icon: 'trash', label: 'Удалить', fn: del },
  ] : [
    { icon: 'add', label: 'Добавить', fn: () => $('file').click() },
    { icon: 'mic', label: 'Запись', fn: recordSheet },
    { icon: 'cut', label: 'Разрезать', fn: split },
    { icon: 'paste', label: 'Вставить', fn: paste, hide: !S.clip },
    { icon: 'marker', label: 'Маркер', fn: marker },
    { icon: 'note', label: 'Ритм', fn: rhythmSheet },
    { icon: 'gap', label: 'Тишина', fn: addSilenceSheet },
    { icon: 'list', label: 'Главы', fn: chaptersSheet },
    { icon: 'zout', label: 'Вписать всё', fn: () => fitRange(0, M.total(S.p)) },
    { icon: 'check', label: 'Выбрать', fn: () => { S.multiMode = true; S.sel = null; $('stage').classList.add('multi'); tl.markSel(); updateUi(); toast('Нажимайте на клипы, чтобы выбрать несколько'); } },
    { icon: 'list', label: 'Дорожка', fn: () => trackSheet(S.cur) },
    { icon: 'magnet', label: 'Магнит', tg: true, on: S.settings.snap, fn: () => setting('snap') },
    { icon: 'ripple', label: 'Сдвиг', tg: true, on: S.settings.ripple, fn: () => setting('ripple') },
    { icon: 'ripple', label: 'Цикл', tg: true, on: S.settings.loop, fn: () => setting('loop') },
    { icon: 'spark', label: 'Обзор', tg: true, on: S.settings.overview, fn: () => setting('overview') },
    { icon: 'history', label: 'История', fn: histSheet },
  ];
  renderBar($('bar'), items);
}
function setting(k) {
  S.settings[k] = !S.settings[k]; saveSettings(); updateUi();
  const names = { snap: 'Магнит', ripple: 'Сдвиг при удалении', overview: 'Обзор', loop: 'Цикл' };
  toast(names[k] + (S.settings[k] ? ': вкл' : ': выкл'));
  if (k === 'overview') tl.render();
}

/* ---------- листы ---------- */
function volSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  openSheet('Громкость', (b) => {
    b.appendChild(slider({ label: 'Клип', min: 0, max: 2, step: 0.01, value: c.gain, fmt: (v) => Math.round(v * 100) + '%',
      onInput: (v) => { c.gain = v; tl.redrawWave(c); },
      onChange: () => {} }));
    // живое значение пишем в историю при отпускании ползунка
    const inp = b.querySelector('input'); const before0 = M.snapshot(S.p);
    let startSnap = before0, first = true;
    inp.addEventListener('pointerdown', () => { startSnap = M.snapshot(S.p); first = true; });
    inp.addEventListener('input', () => { if (first) { first = false; } });
    inp.addEventListener('change', () => { if (hist.record(S.p, 'Громкость', startSnap)) afterChange(); });
    b.appendChild(button('Нормализовать', '', () => {
      const s = S.sources.get(c.src); if (!s) return;
      const { amp, bps } = s.peaks;
      let pk = 0;
      for (let i = Math.floor(c.start * bps); i <= Math.min(amp.length - 1, Math.ceil(c.end * bps)); i++) if (amp[i] > pk) pk = amp[i];
      if (pk < 1e-4) { toast('Клип тихий — нечего нормализовать'); return; }
      commit('Нормализация', () => { c.gain = clamp(0.891 / pk, 0, 4); });
      closeSheet();
    }));
    b.appendChild(button('Сбросить на 100%', '', () => { commit('Громкость', () => { c.gain = 1; }); closeSheet(); }));
  }, null, { clear: true });
}
function fadeSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const max = Math.max(0.1, M.dur(c) / 2);
  openSheet('Затухание', (b) => {
    const mk = (label, k) => {
      let startSnap = null;
      const s = slider({ label, min: 0, max: +max.toFixed(2), step: 0.05, value: Math.min(c[k], max), fmt: (v) => v.toFixed(2) + ' с',
        onInput: (v) => { c[k] = v; tl.redrawWave(c); } });
      const inp = s.querySelector('input');
      inp.addEventListener('pointerdown', () => { startSnap = M.snapshot(S.p); });
      inp.addEventListener('change', () => { if (startSnap && hist.record(S.p, 'Затухание', startSnap)) afterChange(); });
      b.appendChild(s);
    };
    mk('Нарастание в начале', 'fi'); mk('Затухание в конце', 'fo');
  }, null, { clear: true });
}
function trackSheet(id) {
  const t = M.trackById(S.p, id); if (!t) return;
  S.cur = t.id; tl.render(); tl.setPlayhead(S.playhead);
  openSheet('Дорожка ' + (S.p.tracks.indexOf(t) + 1), (b, api) => {
    const f = document.createElement('div'); f.className = 'fld';
    f.innerHTML = `<input class="tx" maxlength="30" aria-label="${tt('Название')}">`;
    const inp = f.firstChild; inp.value = t.name;
    inp.onchange = () => commit('Название дорожки', () => { t.name = inp.value.trim() || t.name; });
    b.appendChild(f);
    let startSnap = null;
    const s = slider({ label: 'Громкость дорожки', min: 0, max: 2, step: 0.01, value: t.vol, fmt: (v) => Math.round(v * 100) + '%', onInput: (v) => { t.vol = v; } });
    const sl = s.querySelector('input');
    sl.addEventListener('pointerdown', () => { startSnap = M.snapshot(S.p); });
    sl.addEventListener('change', () => { if (startSnap && hist.record(S.p, 'Громкость дорожки', startSnap)) afterChange(); });
    b.appendChild(s);
    const eqNames = ['Низкие', 'Средние', 'Высокие'];
    let eqSnap = null;
    eqNames.forEach((nm, k) => {
      const s2 = slider({ label: nm, min: -12, max: 12, step: 0.5, value: (t.eq || [0, 0, 0])[k], fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' дБ',
        onInput: (v) => { t.eq = t.eq || [0, 0, 0]; t.eq[k] = v; } });
      const i2 = s2.querySelector('input');
      i2.addEventListener('pointerdown', () => { eqSnap = M.snapshot(S.p); });
      i2.addEventListener('change', () => { if (eqSnap && hist.record(S.p, 'Эквалайзер', eqSnap)) afterChange(); eqSnap = null; });
      b.appendChild(s2);
    });
    const mkT = (label, key, min, max, step, fmtF, def) => {
      let sn = null;
      const s3 = slider({ label, min, max, step, value: t[key] == null ? def : t[key], fmt: fmtF, onInput: (v) => { t[key] = v; } });
      const i3 = s3.querySelector('input');
      i3.addEventListener('pointerdown', () => { sn = M.snapshot(S.p); });
      i3.addEventListener('change', () => { if (sn && hist.record(S.p, label, sn)) afterChange(); sn = null; });
      b.appendChild(s3);
    };
    mkT('Панорама', 'pan', -1, 1, 0.05, (v) => (Math.abs(v) < 0.025 ? 'Центр' : (v < 0 ? 'Л ' : 'П ') + Math.round(Math.abs(v) * 100)), 0);
    mkT('Компрессор', 'comp', 0, 1, 0.05, (v) => (v === 0 ? 'Выкл' : Math.round(v * 100) + '%'), 0);
    b.appendChild(button('Громкость по времени…', '', () => autoSheet(t.id)));
    const ord = document.createElement('div'); ord.className = 'row2';
    const idx0 = S.p.tracks.indexOf(t);
    const mv = (d) => commit('Порядок дорожек', () => { const k = S.p.tracks.indexOf(t), j = k + d; if (j < 0 || j >= S.p.tracks.length) return; S.p.tracks.splice(k, 1); S.p.tracks.splice(j, 0, t); });
    const up = button('Выше', '', () => { mv(-1); api.close(); }); up.disabled = idx0 === 0;
    const dn = button('Ниже', '', () => { mv(1); api.close(); }); dn.disabled = idx0 === S.p.tracks.length - 1;
    ord.append(up, dn); b.appendChild(ord);
    b.appendChild(toggleRow('Без звука', t.mute, (v) => commit('Без звука', () => { t.mute = v; })));
    b.appendChild(toggleRow('Соло', t.solo, (v) => commit('Соло', () => { t.solo = v; })));
    b.appendChild(toggleRow('Заблокировать', t.lock, (v) => commit('Блокировка', () => { t.lock = v; })));
    const del = button('Удалить дорожку', 'd', async () => {
      if (S.p.tracks.length <= 1) { toast('Нельзя удалить единственную дорожку'); return; }
      const n = S.p.clips.filter((c) => c.tr === t.id).length;
      if (n && !(await confirmDlg('Удалить дорожку?', `Вместе с ней удалятся клипы: ${n}. Это можно отменить.`))) return;
      commit('Удаление дорожки', () => { M.removeTrack(S.p, t.id); });
      api.close();
    });
    b.appendChild(del);
  });
}
function histSheet() {
  openSheet('История', (b, api) => {
    const draw = () => {
      b.innerHTML = '';
      const l = document.createElement('div'); l.className = 'list';
      const row = (label, idx, cur, fut) => {
        const r = document.createElement('button');
        r.className = 'it' + (cur ? ' cur' : '') + (fut ? ' fut' : '');
        r.innerHTML = `<div class="t"><b>${esc(tt(label))}</b></div>`;
        r.onclick = () => { hist.jump(S.p, idx); afterChange(); draw(); };
        l.appendChild(r);
      };
      for (let i = hist.stack.length - 1; i >= 0; i--) row(hist.stack[i].label, i + 1, hist.idx === i + 1, i + 1 > hist.idx);
      row('Исходное состояние', 0, hist.idx === 0, false);
      if (!hist.stack.length) l.insertAdjacentHTML('afterbegin', `<div class="note">${tt('Пока нет действий')}</div>`);
      b.appendChild(l);
    };
    draw();
  });
}
function projSheet() {
  openSheet('Проекты', async (b, api) => {
    const draw = async () => {
      let list = [];
      try { list = await DB.listProjects(); } catch (e) {}
      list.sort((a, c) => c.updated - a.updated);
      b.innerHTML = '';
      b.appendChild(button('Новый проект', 'w', async () => { api.close(); await newProject(); }));
      const l = document.createElement('div'); l.className = 'list'; l.style.marginTop = '8px';
      for (const p of list) {
        const T = p.clips.reduce((m, c) => Math.max(m, c.at + (c.end - c.start)), 0);
        const r = document.createElement('div'); r.className = 'it' + (S.p && p.id === S.p.id ? ' cur' : '');
        r.innerHTML = `<button class="t" style="text-align:left"><b>${esc(p.name)}</b><span>${fmtSec(T)} · ${tt('клипов: ')}${p.clips.length} · ${new Date(p.updated).toLocaleDateString(LANG)}</span></button>` +
          `<button class="ib" aria-label="${tt('Дублировать')}">${ic('dup')}</button><button class="ib" aria-label="${tt('Удалить')}">${ic('trash')}</button>`;
        const [open, dp, rm] = r.querySelectorAll('button');
        open.onclick = async () => { api.close(); if (S.p.id !== p.id) { save.flush(); await openProject(p.id); } };
        dp.onclick = async () => {
          const c = JSON.parse(JSON.stringify(p)); c.id = uid('p'); c.name = p.name + ' (копия)'; c.created = c.updated = Date.now();
          await DB.putProject(c); draw();
        };
        rm.onclick = async () => {
          if (!(await confirmDlg('Удалить проект?', `«${p.name}» будет удалён без возможности восстановления.`))) return;
          await deleteProject(p.id);
          if (S.p.id === p.id) { api.close(); await startup(true); } else draw();
        };
        l.appendChild(r);
      }
      b.appendChild(l);
      const r2 = document.createElement('div'); r2.className = 'row2';
      r2.append(button('Копия в файл', '', () => { api.close(); backupProject(); }), button('Открыть из файла', '', () => $('volnaFile').click()));
      b.appendChild(r2);
      const lg = document.createElement('div'); lg.className = 'fld';
      lg.innerHTML = `<div class="lb"><span>${tt('Язык')}</span></div>`;
      lg.appendChild(seg([['auto', 'Auto'], ['ru', 'Русский'], ['en', 'English']], S.settings.lang || 'auto', (v) => { S.settings.lang = v; saveSettings(); save.flush(); location.reload(); }));
      b.appendChild(lg);
      b.appendChild(button('Как пользоваться', '', () => { api.close(); showTour(); }));
      const u = await DB.usage();
      if (u && u.usage) b.insertAdjacentHTML('beforeend', `<div class="note">${tt('Занято на устройстве: ')}${fmtBytes(u.usage)}${u.quota ? tt(' из ') + fmtBytes(u.quota) : ''}${tt('. Всё хранится только у вас.')}</div>`);
    };
    draw();
  });
}
function exportSheet() {
  if (!S.p.clips.length) { toast('Нечего экспортировать'); return; }
  pause();
  let token = null, range = 'all';
  const getRange = () => {
    const T = M.total(S.p);
    if (range === 'clip' && selClip()) { const c = selClip(); return [c.at, c.at + M.dur(c)]; }
    if (range === 'seg') {
      const bd = [0, ...S.p.markers.filter((x) => x > 0.01 && x < T - 0.01), T];
      let i = bd.length - 2;
      for (let k = 0; k < bd.length - 1; k++) if (S.playhead >= bd[k] && S.playhead < bd[k + 1]) { i = k; break; }
      return [bd[i], bd[i + 1]];
    }
    return [0, T];
  };
  openSheet('Экспорт', (b, api) => {
    const T0 = M.total(S.p);
    const info = document.createElement('div'); info.className = 'note'; info.style.margin = '0 0 10px';
    b.appendChild(info);
    const sizeInfo = () => {
      const [ra, rb] = getRange(), T = rb - ra;
      const f0 = S.settings.fmt, bytes = f0 === 'mp3' ? T * (S.settings.kbps === 'auto' ? 220 : S.settings.kbps) * 125 : f0 === 'ogg' ? T * (S.settings.okbps === 'auto' ? 110 : S.settings.okbps) * 125 : f0 === 'flac' ? T * 44100 * 4 * 0.6 : T * 44100 * 4;
      info.textContent = `${range === 'all' ? '' : fmt(ra) + '–' + fmt(rb) + ' · '}${fmtSec(T)} ${tt(' · примерно ')}${fmtBytes(bytes)}`;
    };
    const fld = (label, el) => { const d = document.createElement('div'); d.className = 'fld'; d.innerHTML = `<div class="lb"><span>${tt(label)}</span></div>`; d.appendChild(el); return d; };
    const kbBox = document.createElement('div');
    const drawKb = () => {
      const f1 = S.settings.fmt; kbBox.innerHTML = '';
      if (f1 === 'mp3') kbBox.appendChild(fld('Качество MP3, кбит/с', seg([['auto', 'Авто'], [128, '128'], [192, '192'], [256, '256'], [320, '320']], S.settings.kbps, (v) => { S.settings.kbps = v; saveSettings(); sizeInfo(); })));
      else if (f1 === 'ogg') kbBox.appendChild(fld('Качество Opus, кбит/с', seg([['auto', 'Авто'], [64, '64'], [96, '96'], [128, '128'], [192, '192']], S.settings.okbps, (v) => { S.settings.okbps = v; saveSettings(); sizeInfo(); })));
    };
    const fmts = [['mp3', 'MP3'], ['wav', 'WAV'], ['flac', 'FLAC']];
    if (OPUS_OK) fmts.push(['ogg', 'OGG']);
    if (!fmts.some((x) => x[0] === S.settings.fmt)) S.settings.fmt = 'mp3';
    const fm = fld('Формат', seg(fmts, S.settings.fmt, (v) => { S.settings.fmt = v; saveSettings(); drawKb(); sizeInfo(); }));
    drawKb();
    b.append(fm, kbBox);
    b.appendChild(fld('Громкость итога', seg([['off', 'Как есть'], ['peak', 'Пик −1 дБ'], ['-16', '−16 LUFS'], ['-14', '−14 LUFS']], S.settings.loud || 'off', (v) => { S.settings.loud = v; saveSettings(); })));
    b.appendChild(toggleRow('Защита от перегруза', S.settings.limiter, (v) => { S.settings.limiter = v; saveSettings(); }));
    const meta = S.p.meta = S.p.meta || { on: false }, tagBox = document.createElement('div');
    const drawTags = () => {
      tagBox.innerHTML = ''; if (!meta.on) return;
      const f = S.settings.fmt;
      if (f !== 'mp3' && f !== 'wav') { const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Теги записываются в MP3 и WAV.'); tagBox.appendChild(n); return; }
      for (const [k, label] of [['title', 'Название'], ['artist', 'Исполнитель'], ['album', 'Альбом'], ['year', 'Год']]) {
        const i = document.createElement('input'); i.className = 'tx'; i.placeholder = tt(label); i.value = meta[k] || (k === 'title' ? S.p.name : '') || ''; if (k === 'year') i.inputMode = 'numeric';
        i.oninput = () => { meta[k] = i.value; save(); }; i.style.marginTop = '8px'; tagBox.appendChild(i);
      }
      if (f === 'mp3') {
        const cv = button(meta.cover ? 'Заменить обложку' : 'Выбрать обложку', '', () => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.onchange = async () => { if (inp.files[0]) { try { meta.cover = TG.b64(await TG.coverFromFile(inp.files[0])); save(); drawTags(); } catch (e) { toast('Не удалось прочитать картинку'); } } }; inp.click(); });
        tagBox.appendChild(cv);
        if (meta.cover) { const im = document.createElement('img'); im.src = 'data:image/jpeg;base64,' + meta.cover; im.style.cssText = 'width:84px;height:84px;object-fit:cover;border-radius:20px;display:block;margin:8px 0'; tagBox.appendChild(im); tagBox.appendChild(button('Убрать обложку', 'd', () => { meta.cover = ''; save(); drawTags(); })); }
      }
    };
    b.appendChild(toggleRow('Добавить теги (название, исполнитель)', meta.on, (v) => { meta.on = v; save(); drawTags(); }));
    b.appendChild(tagBox); drawTags();
    fm.addEventListener('click', () => setTimeout(drawTags, 0));
    sizeInfo();
    const rngOpts = [['all', 'Весь проект']];
    if (selClip()) rngOpts.push(['clip', 'Клип']);
    rngOpts.push(['seg', 'Между маркерами']);
    if (!rngOpts.some((x) => x[0] === range)) range = 'all';
    const rf = fld('Что экспортировать', seg(rngOpts, range, (v) => { range = v; sizeInfo(); }));
    b.insertBefore(rf, fm);
    const bar = document.createElement('div'); bar.className = 'bar'; bar.innerHTML = '<i></i>'; bar.style.display = 'none';
    const st = document.createElement('div'); st.className = 'note'; st.style.display = 'none';
    const go = button('Создать файл', 'w', async () => {
      token = { cancelled: false };
      go.style.display = 'none'; bar.style.display = ''; st.style.display = ''; cancelBtn.style.display = '';
      const prog = (v, txt) => { bar.firstChild.style.width = Math.round(v * 100) + '%'; st.textContent = tt(txt); };
      try {
        const blob = await doExport(prog, token, getRange());
        if (!blob) return;
        cancelBtn.style.display = 'none'; bar.style.display = 'none';
        st.textContent = tt('Готово · ') + fmtBytes(blob.size) + (lastStats ? ' · ' + lastStats : '');
        const name = (S.p.name || 'Волна').replace(/[\\/:*?"<>|]+/g, '') + (range === 'all' ? '' : ' (участок)') + '.' + S.settings.fmt;
        b.appendChild(button('Сохранить / Поделиться', 'w', () => saveBlob(blob, name)));
      } catch (e) {
        console.error(e);
        bar.style.display = 'none'; cancelBtn.style.display = 'none'; go.style.display = '';
        st.textContent = tt(e && e.message === 'lame'
          ? 'Не удалось загрузить MP3-кодек. Положите lame.min.js рядом с index.html или проверьте интернет. WAV работает без него.'
          : 'Не удалось создать файл. Попробуйте короче проект или формат WAV.');
      }
    });
    const cancelBtn = button('Отмена', '', () => { if (token) token.cancelled = true; api.close(); });
    cancelBtn.style.display = 'none';
    b.append(bar, st, go, cancelBtn);
    b.appendChild(button('Копия проекта (.volna)', '', () => { api.close(); backupProject(); }));
  }, () => { if (token) token.cancelled = true; }, { modal: false });
}
let lastStats = '';
async function doExport(prog, token, [ra, rb]) {
  const mp3 = S.settings.fmt === 'mp3';
  if (mp3) { prog(0.02, 'Загружаю MP3-кодек…'); await E.loadLame(); }
  prog(0.05, 'Собираю микс…');
  await new Promise((r) => setTimeout(r, 30));
  const fmtId = S.settings.fmt, buf = await E.renderMix(S.p, S.sources, fmtId === 'ogg' ? 48000 : 44100, ra, rb);
  if (token.cancelled) return null;
  await new Promise((r) => setTimeout(r, 20));
  const L = S.settings.loud || 'off';
  if (L === 'peak') E.normalizeBuffer(buf, -1);
  else if (L === '-16' || L === '-14') {
    prog(0.2, 'Измеряю громкость…');
    const m0 = E.measure(buf);
    if (isFinite(m0.lufs)) E.scaleBuffer(buf, Math.pow(10, (+L - m0.lufs) / 20));
    E.guardPeaks(buf, 0.891);
  } else if (S.settings.limiter) E.guardPeaks(buf);
  await new Promise((r) => setTimeout(r, 20));
  const fin = E.measure(buf);
  lastStats = isFinite(fin.lufs) ? fin.lufs.toFixed(1) + ' LUFS · ' + tt('пик ') + fin.peakDb.toFixed(1) + (LANG === 'ru' ? ' дБ' : ' dB') : '';
  prog(0.3, mp3 ? 'Кодирую MP3…' : fmtId === 'flac' ? 'Кодирую FLAC…' : fmtId === 'ogg' ? 'Кодирую Opus…' : 'Пишу WAV…');
  if (fmtId === 'flac') return encodeFlac(buf, (v) => prog(0.3 + v * 0.7, 'Кодирую FLAC… ' + Math.round(v * 100) + '%'), token);
  const mono = buf.numberOfChannels === 1 || (() => { const a = buf.getChannelData(0), c = buf.getChannelData(1); for (let i = 0; i < a.length; i += 97) if (Math.abs(a[i] - c[i]) > 2e-3) return false; return true; })();
  const kb = S.settings.kbps === 'auto' ? (mono ? 128 : 256) : S.settings.kbps, okb = S.settings.okbps === 'auto' ? (mono ? 64 : 128) : S.settings.okbps;
  if (fmtId === 'ogg') return encodeOpus(buf, okb, (v) => prog(0.3 + v * 0.7, 'Кодирую Opus… ' + Math.round(v * 100) + '%'), token);
  const meta = S.p.meta && S.p.meta.on ? S.p.meta : null;
  if (!mp3) {
    await new Promise((r) => setTimeout(r, 20)); const w = E.encodeWav(buf);
    return meta ? new Blob([TG.wavInfo(await w.arrayBuffer(), meta)], { type: 'audio/wav' }) : w;
  }
  const mb = await E.encodeMp3(buf, kb, (v) => prog(0.3 + v * 0.7, 'Кодирую MP3… ' + Math.round(v * 100) + '%'), token);
  if (!mb || !meta) return mb;
  const tag = TG.id3v23(meta, meta.cover ? TG.unb64(meta.cover) : null);
  return tag.length ? new Blob([tag, mb], { type: 'audio/mpeg' }) : mb;
}
async function saveBlob(blob, name) {
  try {
    const f = new File([blob], name, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: name }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/* ---------- файлы ---------- */
async function addFiles(files) {
  const list = [...files];
  if (!list.length) return;
  const t = curTrack();
  if (t.lock) { toast('Дорожка заблокирована'); return; }
  busy('Загружаю…');
  let ok = 0, bad = [];
  try {
    for (const f of list) {
      try {
        busy('Читаю: ' + f.name);
        const ab = await f.arrayBuffer();
        const buffer = await E.decode(ab.slice(0));
        const id = uid('s');
        const name = f.name.replace(/\.[^.]+$/, '');
        S.sources.set(id, { buffer, peaks: E.makePeaks(buffer), name });
        S.p.assets[id] = { name, dur: buffer.duration, size: f.size };
        try { await DB.putAsset({ id, name, type: f.type, data: new Blob([ab], { type: f.type }) }); } catch (e) { if (!saveWarned) { saveWarned = true; toast('Автосохранение недоступно — файлы не сохранятся'); } }
        const clip = M.newClip(id, buffer.duration, t.id);
        commit('Добавление «' + name + '»', () => { M.insertAt(S.p, t.id, S.playhead, [clip]); });
        S.sel = clip.id; S.playhead = clip.at + M.dur(clip); ok++;
        refresh();
      } catch (e) { console.warn(e); bad.push(f.name); }
    }
  } finally { busy(false); }
  if (bad.length) toast('Не удалось прочитать: ' + bad.join(', ').slice(0, 60));
  else if (ok) toast('Добавлено: ' + ok);
}

/* ---------- точки громкости ---------- */
function envSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const s = S.sources.get(c.src); if (!s) return;
  openSheet('Точки громкости', (b) => {
    const cv = document.createElement('canvas');
    cv.style.cssText = 'width:100%;height:170px;display:block;background:rgba(0,0,0,.35);border-radius:12px;touch-action:none';
    b.appendChild(cv);
    const note = document.createElement('div'); note.className = 'note';
    note.textContent = tt('Нажмите, чтобы добавить точку. Тяните точку, чтобы менять громкость. Середина — 100%.');
    b.appendChild(note);
    const MAXV = 2, d = Math.min(2, devicePixelRatio || 1);
    const r = cv.getBoundingClientRect(); cv.width = Math.round(r.width * d); cv.height = Math.round(170 * d);
    let sel = null, drag = null;
    const len = c.end - c.start;
    const X = (sv) => (sv - c.start) / len * cv.width, Y = (v) => (1 - v / MAXV) * cv.height;
    const draw = () => {
      const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      const { amp, bps } = s.peaks;
      g.fillStyle = 'rgba(255,255,255,.18)';
      for (let x = 0; x < cv.width; x += 3 * d) {
        const i0 = Math.floor((c.start + x / cv.width * len) * bps), i1 = Math.max(i0, Math.floor((c.start + (x + 3 * d) / cv.width * len) * bps));
        let m = 0; for (let k = i0; k <= Math.min(i1, amp.length - 1); k++) if (amp[k] > m) m = amp[k];
        const h = Math.min(1, m * c.gain) * cv.height * 0.45; g.fillRect(x, cv.height / 2 - h, 2 * d, 2 * h);
      }
      g.strokeStyle = 'rgba(255,255,255,.25)'; g.setLineDash([4 * d, 4 * d]); g.lineWidth = d;
      g.beginPath(); g.moveTo(0, Y(1)); g.lineTo(cv.width, Y(1)); g.stroke(); g.setLineDash([]);
      const e = c.env || [];
      g.strokeStyle = '#fff'; g.lineWidth = 2.5 * d; g.beginPath();
      g.moveTo(0, Y(M.envAt(c, c.start)));
      for (const q of e) g.lineTo(X(q[0]), Y(q[1]));
      g.lineTo(cv.width, Y(M.envAt(c, c.end))); g.stroke();
      for (const q of e) { g.beginPath(); g.arc(X(q[0]), Y(q[1]), (q === sel ? 9 : 7) * d, 0, 7); g.fillStyle = q === sel ? '#fff' : '#111'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2 * d; g.stroke(); }
      if (sel) { g.fillStyle = '#fff'; g.font = `${12 * d}px sans-serif`; g.fillText(Math.round(sel[1] * 100) + '%', Math.min(cv.width - 40 * d, X(sel[0]) + 12 * d), Math.max(16 * d, Y(sel[1]) - 12 * d)); }
      del.disabled = !sel;
    };
    const pos = (ev) => { const rr = cv.getBoundingClientRect(); return [clamp((ev.clientX - rr.left) / rr.width, 0, 1), clamp((ev.clientY - rr.top) / rr.height, 0, 1)]; };
    const sort = () => c.env.sort((x, y) => x[0] - y[0]);
    cv.onpointerdown = (ev) => {
      cv.setPointerCapture(ev.pointerId);
      const [px, py] = pos(ev), rr = cv.getBoundingClientRect();
      drag = { snap: M.snapshot(S.p) };
      c.env = c.env || [];
      let hit = null, bd = 22;
      for (const q of c.env) { const dd = Math.hypot((q[0] - c.start) / len * rr.width - px * rr.width, (1 - q[1] / MAXV) * rr.height - py * rr.height); if (dd < bd) { bd = dd; hit = q; } }
      if (!hit) { hit = [c.start + px * len, clamp((1 - py) * MAXV, 0, MAXV)]; c.env.push(hit); sort(); }
      sel = hit; draw();
    };
    cv.onpointermove = (ev) => {
      if (!drag || !sel) return;
      const [px, py] = pos(ev);
      sel[0] = c.start + px * len;
      let v = clamp((1 - py) * MAXV, 0, MAXV); if (Math.abs(v - 1) < 0.05) v = 1; sel[1] = v;
      sort(); draw(); tl.redrawWave(c);
    };
    cv.onpointerup = cv.onpointercancel = () => { if (!drag) return; const sn = drag.snap; drag = null; if (hist.record(S.p, 'Точки громкости', sn)) afterChange(); };
    const del = button('Удалить точку', '', () => {
      if (!sel) return;
      const sn = M.snapshot(S.p); c.env = c.env.filter((q) => q !== sel); if (!c.env.length) delete c.env; sel = null;
      hist.record(S.p, 'Удаление точки', sn); afterChange(); draw();
    });
    const rst = button('Сбросить кривую', '', () => { if (!c.env) return; const sn = M.snapshot(S.p); delete c.env; sel = null; hist.record(S.p, 'Сброс кривой', sn); afterChange(); draw(); });
    const row = document.createElement('div'); row.className = 'row2'; row.append(del, rst); b.appendChild(row);
    draw();
  });
}

/* ---------- удаление пауз ---------- */
function silenceSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const s = S.sources.get(c.src); if (!s) return;
  let thr = -40, minLen = 0.5, segs = [];
  openSheet('Паузы', (b, api) => {
    const info = document.createElement('div'); info.className = 'note'; info.style.margin = '0 0 4px';
    const calc = () => {
      segs = M.nonSilent(s.peaks.amp, s.peaks.bps, c.start, c.end, thr, minLen);
      const keep = segs.reduce((sum, [x, y]) => sum + y - x, 0) / M.rate(c), cut = M.dur(c) - keep;
      info.textContent = segs.length && cut > 0.05 ? tt('Будет вырезано: ') + cut.toFixed(1) + tt(' с') + ' · ' + tt('кусков: ') + segs.length : tt('Пауз не найдено');
      go.disabled = !(segs.length && cut > 0.05);
    };
    b.appendChild(slider({ label: 'Порог тишины', min: -60, max: -20, step: 1, value: thr, fmt: (v) => v + ' дБ', onInput: (v) => { thr = v; calc(); } }));
    b.appendChild(slider({ label: 'Минимальная пауза', min: 0.1, max: 2, step: 0.05, value: minLen, fmt: (v) => v.toFixed(2) + ' с', onInput: (v) => { minLen = v; calc(); } }));
    b.appendChild(info);
    const go = button('Убрать паузы', 'w', () => {
      let parts; commit('Удаление пауз', () => { parts = M.cutSilence(S.p, c, segs); });
      if (parts) { S.sel = parts[0].id; updateUi(); toast('Пауз убрано, кусков: ' + parts.length, 'Вернуть', undo); }
      api.close();
    });
    b.appendChild(go); calc();
  });
}

/* ---------- кроссфейд ---------- */
function prevOf(c) {
  let best = null;
  for (const o of S.p.clips) if (o !== c && o.tr === c.tr && o.at < c.at - 1e-6 && (!best || o.at > best.at)) best = o;
  return best;
}
function setCross(prev, c, X) {
  const J = prev.at + M.dur(prev); // конец предыдущего клипа
  const delta = (J - X) - c.at;
  for (const o of S.p.clips) if (o !== c && o.tr === c.tr && o.at >= c.at + M.dur(c) - 1e-3) o.at += delta;
  c.at = J - X;
  prev.fo = X; c.fi = X;
}
function crossSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const prev = prevOf(c);
  const J = prev ? prev.at + M.dur(prev) : 0;
  if (!prev || c.at - J > 0.05) { toast('Кроссфейд нужен между двумя соседними клипами: придвиньте клип к предыдущему'); return; }
  const max = +Math.min(3, M.dur(prev) / 2, M.dur(c) / 2).toFixed(2);
  openSheet('Кроссфейд', (b) => {
    const cur = Math.max(0, J - c.at);
    const s = slider({ label: 'Перекрытие клипов', min: 0, max: max, step: 0.05, value: Math.min(cur, max), fmt: (v) => v.toFixed(2) + ' с',
      onChange: (v) => commit('Кроссфейд', () => setCross(prev, c, v), 'xf') });
    b.appendChild(s);
    b.appendChild(button('Убрать кроссфейд', '', () => { commit('Кроссфейд', () => setCross(prev, c, 0)); s.set(0); }));
    const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Клипы перекрываются, первый затухает, второй нарастает. Следующие клипы сдвигаются.'); b.appendChild(n);
  }, null, { clear: true });
}

/* ---------- участок: точная обрезка, вырезание, тишина, бип (по времени с миллисекундами) ---------- */
function rangeSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const s = S.sources.get(c.src); if (!s) return;
  const D = +M.dur(c).toFixed(3);
  const inside = S.playhead > c.at && S.playhead < c.at + D;
  let a = inside ? +(S.playhead - c.at).toFixed(3) : 0, b = D, mode = 'keep';
  openSheet('Участок клипа', (body, api) => {
    const stat = document.createElement('div'); stat.className = 'note'; stat.style.margin = '0 0 10px';
    const mkF = (label, get, set, fromCursor) => {
      const f = document.createElement('div'); f.className = 'fld';
      f.innerHTML = `<div class="lb"><span>${tt(label)}</span></div><div class="row2"><input class="tx" type="number" inputmode="decimal" step="0.001" min="0" max="${D}" aria-label="${tt(label)}"><button class="btn sm" style="width:auto;margin:0">${tt('Курсор')}</button></div>`;
      const inp = f.querySelector('input'); inp.value = get().toFixed(3);
      inp.oninput = () => { const v = parseFloat(inp.value); if (isFinite(v)) { set(clamp(v, 0, D)); upd(); } };
      inp.onblur = () => { inp.value = get().toFixed(3); };
      f.querySelector('button').onclick = () => { const v = S.playhead - c.at; if (v < 0 || v > D) { toast('Курсор вне клипа'); return; } set(+v.toFixed(3)); inp.value = get().toFixed(3); upd(); };
      return f;
    };
    const s1 = seg([['keep', 'Оставить'], ['cut', 'Вырезать'], ['mute', 'Тишина'], ['beep', 'Бип']], mode, (v) => { mode = v; s2.querySelectorAll('button').forEach((x) => x.classList.remove('on')); upd(); });
    const s2 = seg([['noise', 'Шум'], ['reverse', 'Реверс'], ['muffle', 'Глухо']], null, (v) => { mode = v; s1.querySelectorAll('button').forEach((x) => x.classList.remove('on')); upd(); });
    body.append(s1, s2);
    body.appendChild(mkF('Начало, с', () => a, (v) => { a = v; }));
    body.appendChild(mkF('Конец, с', () => b, (v) => { b = v; }));
    body.appendChild(stat);
    const go = button('Применить', 'w', async () => {
      const lo = Math.min(a, b), hi = Math.max(a, b);
      if (hi - lo < M.MINLEN) { toast('Участок слишком короткий'); return; }
      if (mode === 'keep') { commit('Обрезка по времени', () => M.keepRange(S.p, c, lo, hi, S.settings.ripple)); api.close(); return; }
      if (mode === 'cut') {
        let res; commit('Вырезание участка', () => { res = M.removeRange(S.p, c, lo, hi, S.settings.ripple); });
        S.sel = (res[1] || res[0] || {}).id || null; api.close(); updateUi(); toast('Участок вырезан', 'Вернуть', undo); return;
      }
      busy('Обрабатываю…');
      try {
        await new Promise((r) => setTimeout(r, 20));
        const buf = s.buffer, sr = buf.sampleRate, rt = M.rate(c);
        const i0 = Math.max(0, Math.floor(c.start * sr)), i1 = Math.min(buf.length, Math.ceil(c.end * sr)), n = Math.max(1, i1 - i0);
        const nb = E.ctx().createBuffer(buf.numberOfChannels, n, sr);
        const x0 = Math.floor(lo * rt * sr), x1 = Math.min(n, Math.ceil(hi * rt * sr)), fade = Math.floor(0.005 * sr);
        for (let ch = 0; ch < buf.numberOfChannels; ch++) {
          const dst = nb.getChannelData(ch); dst.set(buf.getChannelData(ch).subarray(i0, i1));
          if (x1 > x0) dst.set(X.censorFill(mode, x1 - x0, sr, dst.slice(x0, x1)), x0);
        }
        const id = uid('s'), name = s.name + ({ mute: ' ◌', beep: ' ▲', noise: ' ≈', reverse: ' ⟲', muffle: ' ░' }[mode]);
        S.sources.set(id, { buffer: nb, peaks: E.makePeaks(nb), name });
        S.p.assets[id] = { name, dur: nb.duration, size: n * 4 };
        try { await DB.putAsset({ id, name, type: 'audio/wav', data: E.encodeWav(nb) }); } catch (e) {}
        busy(false); api.close();
        const off = c.start;
        commit({ mute: 'Тишина', beep: 'Бип', noise: 'Шум', reverse: 'Реверс', muffle: 'Глухо' }[mode], () => { if (c.env) c.env = c.env.map((q) => [Math.max(0, q[0] - off), q[1]]); c.src = id; c.end = c.end - c.start; c.start = 0; });
      } catch (e) { console.error(e); busy(false); toast('Не удалось обработать клип'); }
    });
    function upd() {
      const lo = Math.min(a, b), hi = Math.max(a, b), len = hi - lo;
      const newLen = mode === 'keep' ? len : mode === 'cut' ? D - len : D;
      stat.textContent = `${tt('Было')}: ${fmt(D)} · ${tt('Станет')}: ${fmt(newLen)} · ${tt('Участок')}: ${fmt(len)}`;
      go.disabled = len < M.MINLEN;
    }
    body.appendChild(go); upd();
  });
}

/* ---------- эффекты (свои алгоритмы, всё считается на устройстве) ---------- */
const MEAS = (chs, sr) => { const b = E.ctx().createBuffer(chs.length, chs[0].length, sr); chs.forEach((d, k) => b.copyToChannel(d, k)); return E.measure(b).lufs; };
function clipChs(c) {
  const s = S.sources.get(c.src); if (!s) return null;
  const buf = s.buffer, sr = buf.sampleRate, i0 = Math.max(0, Math.floor(c.start * sr)), i1 = Math.min(buf.length, Math.ceil(c.end * sr));
  const chs = []; for (let k = 0; k < buf.numberOfChannels; k++) chs.push(buf.getChannelData(k).slice(i0, i1));
  return { s, sr, chs };
}
async function putResult(c, s, sr, out, label, mark) {
  const nb = E.ctx().createBuffer(out.length, out[0].length, sr);
  out.forEach((d, k) => nb.copyToChannel(d instanceof Float32Array ? d : Float32Array.from(d), k));
  const id = uid('s'), name = s.name + ' ' + mark;
  S.sources.set(id, { buffer: nb, peaks: E.makePeaks(nb), name });
  S.p.assets[id] = { name, dur: nb.duration, size: out[0].length * 4 * out.length };
  try { await DB.putAsset({ id, name, type: 'audio/wav', data: E.encodeWav(nb) }); } catch (e) {}
  const off = c.start;
  commit(label, () => { if (c.env) c.env = c.env.map((q) => [Math.max(0, q[0] - off), q[1]]); c.src = id; c.start = 0; c.end = nb.duration; });
}
async function runFx(label, mark, fn) {
  const c = selClip(); if (!c || !guard(c)) return false;
  const g = clipChs(c); if (!g) return false;
  busy('Обрабатываю…');
  try {
    await new Promise((r) => setTimeout(r, 30));
    const out = await fn(g.chs, g.sr);
    await putResult(c, g.s, g.sr, out, label, mark);
    return true;
  } catch (e) { console.error(e); toast('Не удалось обработать клип'); return false; }
  finally { busy(false); }
}
/* Универсальная форма: specs — ползунки {k,label,min,max,step,v,fmt}, переключатели {k,seg:[[v,label]],v}, заметки {note}. */
function fxForm(title, specs, label, mark, fn, { presets } = {}) {
  const c = selClip(); if (!c || !guard(c)) return;
  const P = {}; specs.forEach((q) => { if (q.k) P[q.k] = q.v; });
  const ctl = {};
  openSheet(title, (b, api) => {
    if (presets) b.appendChild(seg(presets.map(([l], i) => [i, l]), -1, (i) => { Object.assign(P, presets[i][1]); for (const k in presets[i][1]) if (ctl[k]) ctl[k].set(P[k]); }));
    for (const q of specs) {
      if (q.note) { const n = document.createElement('div'); n.className = 'note'; n.textContent = tt(q.note); b.appendChild(n); }
      else if (q.seg) b.appendChild(seg(q.seg, q.v, (v) => { P[q.k] = v; }));
      else { const s = slider({ label: q.label, min: q.min, max: q.max, step: q.step, value: q.v, fmt: q.fmt || ((v) => String(v)), onInput: (v) => { P[q.k] = v; } }); ctl[q.k] = s; b.appendChild(s); }
    }
    b.appendChild(button('Применить', 'w', async () => {
      let msg = null;
      const ok = await runFx(label, mark, (chs, sr) => fn(chs, sr, P, (m) => { msg = m; }));
      if (ok) { api.close(); if (msg) toast(msg, null, null, 7000); }
    }));
  });
}
const pct = (v) => Math.round(v * 100) + '%';
const sec = (v) => v.toFixed(2) + ' с';
function fxSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const go = (fn) => () => { closeSheet(true); fn(); };
  const items = [
    ['reverb', 'Реверберация', 'Комната, зал, собор', reverbSheet], ['echo', 'Эхо', 'Повторы звука', echoSheet],
    ['eightd', '8D-звук', 'Кружит вокруг головы', eightDSheet], ['chip', '8-бит', 'Звук старых приставок', chipSheet],
    ['vinyl', 'Старый звук', 'Винил, телефон, кассета', degradeSheet], ['chan', 'Каналы', 'Моно и стерео', channelsSheet],
    ['master', 'Мастеринг', 'Голос, −14 LUFS, ACX', masterSheet], ['loop', 'Лупер', 'Удлинить до нужной длины', loopSheet],
    ['duck', 'Авто-приглушение', 'Музыка тише под голос', duckSheet], ['ring', 'Рингтон', 'Отрезок до 40 секунд', ringSheet],
    ['bpm', 'Темп и тональность', 'Определить BPM и ноту', analyzeSheet]];
  openSheet('Эффекты', (b) => {
    const g = document.createElement('div'); g.className = 'cards';
    for (const [i, t1, t2, fn] of items) {
      const k = document.createElement('button'); k.className = 'card';
      k.innerHTML = `${ic(i, 'big')}<b></b><span></span>`;
      k.querySelector('b').textContent = tt(t1); k.querySelector('span').textContent = tt(t2); k.onclick = go(fn); g.appendChild(k);
    }
    b.appendChild(g);
  });
}
function reverbSheet() {
  fxForm('Реверберация', [
    { k: 'room', label: 'Размер помещения', min: 0, max: 1, step: 0.01, v: 0.6, fmt: pct },
    { k: 'damp', label: 'Поглощение высоких', min: 0, max: 1, step: 0.01, v: 0.4, fmt: pct },
    { k: 'wet', label: 'Количество эффекта', min: 0.05, max: 1, step: 0.01, v: 0.3, fmt: pct },
    { note: 'Хвост удлиняет клип; следующий клип на дорожке он может перекрыть.' }],
  'Реверберация', '≈', (chs, sr, P) => X.reverb(chs, sr, P),
  { presets: [['Комната', { room: 0.3, damp: 0.5, wet: 0.2 }], ['Зал', { room: 0.65, damp: 0.4, wet: 0.3 }], ['Собор', { room: 0.95, damp: 0.25, wet: 0.4 }]] });
}
function echoSheet() {
  fxForm('Эхо', [
    { k: 'delay', label: 'Задержка', min: 0.05, max: 1.5, step: 0.01, v: 0.35, fmt: sec },
    { k: 'fb', label: 'Повторы', min: 0, max: 0.9, step: 0.01, v: 0.4, fmt: pct },
    { k: 'mix', label: 'Громкость эха', min: 0.05, max: 1, step: 0.01, v: 0.45, fmt: pct }],
  'Эхо', '⋯', (chs, sr, P) => X.echo(chs, sr, P));
}
function eightDSheet() {
  fxForm('8D-звук', [
    { k: 'period', label: 'Один оборот за', min: 3, max: 20, step: 1, v: 8, fmt: (v) => v + ' с' },
    { note: 'Звук кружит вокруг головы. Слушать нужно в наушниках.' }],
  '8D-звук', '◐', (chs, sr, P) => X.eightD(chs, sr, P));
}
function chipSheet() {
  fxForm('8-бит', [
    { k: 'bits', label: 'Разрядность', min: 3, max: 8, step: 1, v: 5, fmt: (v) => v + ' бит' },
    { k: 'rate', seg: [[4000, '4 кГц'], [8000, '8 кГц'], [11025, '11 кГц']], v: 8000 },
    { note: 'Звук как у старых приставок: низкая частота дискретизации и грубое квантование.' }],
  '8-бит', '▦', (chs, sr, P) => X.chiptune(chs, sr, P));
}
function degradeSheet() {
  fxForm('Старый звук', [
    { k: 'kind', seg: Object.entries(X.DEGRADE), v: 'vinyl' },
    { k: 'amt', label: 'Сила', min: 0.1, max: 1, step: 0.05, v: 0.6, fmt: pct }],
  'Старый звук', '░', (chs, sr, P) => X.degrade(chs, sr, P.kind, P.amt));
}
function channelsSheet() {
  const c = selClip(); const n = c && S.sources.get(c.src) ? S.sources.get(c.src).buffer.numberOfChannels : 1;
  fxForm('Каналы', [
    { k: 'mode', seg: [['dup', 'Моно → стерео'], ['haas', 'Шире'], ['mix', 'В моно'], ['left', 'Левый'], ['right', 'Правый']], v: n > 1 ? 'mix' : 'dup' },
    { note: 'Моно → стерео: канал копируется в оба уха. «Шире» добавляет крошечную задержку для ощущения простора. Левый и правый — оставить один канал.' }],
  'Каналы', '⇄', (chs, sr, P) => (P.mode === 'dup' || P.mode === 'haas' ? X.toStereo(chs, sr, P.mode) : X.toMono(chs, P.mode)));
}
function masterSheet() {
  fxForm('Улучшение и мастеринг', [
    { k: 'kind', seg: [['voice', 'Голос'], ['music', 'Музыка'], ['m14', '−14 LUFS'], ['acx', 'ACX'], ['lim', 'Лимитер']], v: 'voice' },
    { k: 'dn', seg: [[0, 'Без шумодава'], [1, 'С шумодавом']], v: 0 },
    { note: 'Голос: срез гула, чёткость, выравнивание, −16 LUFS. Музыка: немного баса и «воздуха». −14 LUFS: громкость для стримингов, пик −1 дБ. ACX: аудиокниги (RMS около −20 дБ, пик ниже −3 дБ). Шумодав работает только для режимов «Голос» и «ACX».' }],
  'Мастеринг', '✧', async (chs, sr, P, say) => {
    let y = chs;
    if (+P.dn && (P.kind === 'voice' || P.kind === 'acx')) y = await denoise(y, 0.5);
    if (P.kind === 'voice') y = X.masterTo(X.enhanceVoice(y, sr), sr, -16, -1, MEAS);
    else if (P.kind === 'music') y = X.limit(X.enhanceMusic(y, sr), sr, -1);
    else if (P.kind === 'm14') y = X.masterTo(y, sr, -14, -1, MEAS);
    else if (P.kind === 'lim') y = X.limit(y, sr, -1);
    else {
      y = X.acxMaster(y, sr);
      const r = X.acxCheck(y, sr), f = (v) => v.toFixed(1).replace('-', '−');
      say('ACX: RMS ' + f(r.rms) + ' дБ ' + (r.okRms ? '✓' : '✗') + ' · пик ' + f(r.peak) + ' дБ ' + (r.okPeak ? '✓' : '✗') + ' · шум ' + f(r.noise) + ' дБ ' + (r.okNoise ? '✓' : '✗ (нужно ≤ −60)'));
    }
    return y;
  });
}
function loopSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const D = M.dur(c), mx = Math.min(300, Math.max(D * 10, D + 30)), mn = Math.min(mx - 1, Math.ceil(D + 1));
  fxForm('Лупер и удлинение', [
    { k: 'len', label: 'Итоговая длина', min: mn, max: Math.ceil(mx), step: 1, v: Math.min(Math.ceil(mx), Math.max(mn, Math.round(D * 2))), fmt: (v) => fmt(v) },
    { k: 'xf', label: 'Перекрытие стыков', min: 0, max: 2, step: 0.05, v: 0.1, fmt: sec },
    { note: 'Клип повторяется по кругу до нужной длины, стыки сглаживаются. Лучше всего — для ровных фрагментов и музыки в одном темпе.' }],
  'Лупер', '⟲', (chs, sr, P) => X.loopTo(chs, sr, P.len, P.xf));
}
function duckSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const voices = S.p.clips.filter((v) => v !== c && v.tr !== c.tr && !(M.trackById(S.p, v.tr) || {}).mute);
  if (!voices.length) { toast('Положите голос на другую дорожку, а выбранный клип будет музыкой'); return; }
  let amount = -12, attack = 0.25, release = 0.6;
  openSheet('Авто-приглушение', (b, api) => {
    b.appendChild(slider({ label: 'Насколько тише', min: -30, max: -3, step: 1, value: amount, fmt: (v) => v + ' дБ', onInput: (v) => { amount = v; } }));
    b.appendChild(slider({ label: 'Скорость приглушения', min: 0.05, max: 1, step: 0.05, value: attack, fmt: sec, onInput: (v) => { attack = v; } }));
    b.appendChild(slider({ label: 'Скорость возврата', min: 0.1, max: 2, step: 0.05, value: release, fmt: sec, onInput: (v) => { release = v; } }));
    const n = document.createElement('div'); n.className = 'note';
    n.textContent = tt('Выбранный клип считается музыкой: там, где на других дорожках звучит голос, его громкость плавно снижается. Это точки громкости — их можно подправить вручную.');
    b.appendChild(n);
    b.appendChild(button('Применить', 'w', () => {
      const r = M.rate(c), t0 = c.at, t1 = c.at + M.dur(c), act = [];
      for (const v of voices) {
        const s = S.sources.get(v.src); if (!s) continue;
        const { amp, bps } = s.peaks, a = Math.max(0, Math.floor(v.start * bps)), z = Math.min(amp.length, Math.ceil(v.end * bps));
        act.push({ t0: v.at, amp: amp.slice(a, z).map((q) => q * v.gain), bps: bps * M.rate(v) });
      }
      const pts = X.duckPoints(act, t1, { amount, attack, release, step: 0.05 });
      const at = (t) => M.interp(pts, t);
      const times = new Set([t0, t1]); pts.forEach((q) => { if (q[0] > t0 && q[0] < t1) times.add(q[0]); });
      const env = [...times].sort((x, y) => x - y).map((t) => { const s = c.start + (t - c.at) * r; return [+s.toFixed(4), +(at(t) * (c.env ? M.envAt(c, s) : 1)).toFixed(4)]; });
      commit('Авто-приглушение', () => { c.env = env; });
      api.close(); toast('Музыка приглушается под голос');
    }));
  });
}
function ringSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  let len = 30;
  openSheet('Рингтон', (b, api) => {
    b.appendChild(seg([[15, '15 с'], [20, '20 с'], [30, '30 с'], [40, '40 с']], len, (v) => { len = v; }));
    const n = document.createElement('div'); n.className = 'note';
    n.textContent = tt('Оставит от клипа отрезок такой длины, начиная с курсора (если курсор вне клипа — с начала), и добавит плавное начало и затухание. Потом сохраните через «Экспорт» в MP3 или WAV. Для iPhone нужен формат M4R: его приложение пока не создаёт, конвертируйте файл в приложении «Файлы» или GarageBand.');
    b.appendChild(n);
    b.appendChild(button('Сделать рингтон', 'w', () => {
      const D = M.dur(c), inside = S.playhead > c.at && S.playhead < c.at + D, a = inside ? S.playhead - c.at : 0, b2 = Math.min(D, a + len);
      commit('Рингтон', () => { M.keepRange(S.p, c, a, b2, S.settings.ripple); c.fi = Math.min(0.3, M.dur(c) / 3); c.fo = Math.min(1.5, M.dur(c) / 3); });
      api.close(); toast('Рингтон: ' + fmt(M.dur(c)));
    }));
  });
}
function analyzeSheet() {
  const c = selClip(); if (!c) return;
  openSheet('Темп и тональность', (b, api) => {
    const out = document.createElement('div'); out.className = 'note'; out.textContent = tt('Считаю…'); b.appendChild(out);
    setTimeout(() => {
      const g = clipChs(c); if (!g) return;
      const bpm = X.detectBpm(g.chs, g.sr), key = X.detectKey(g.chs, g.sr);
      out.textContent = (bpm ? tt('Темп: ') + Math.round(bpm) + tt(' уд/мин') : tt('Темп определить не удалось')) + '\n' +
        (key ? tt('Тональность: ') + key.name + (key.mode === 'major' ? tt(' мажор') : tt(' минор')) : tt('Тональность определить не удалось')) + '\n' +
        tt('Оценка приблизительная: для музыки с чётким ритмом она точнее.');
      out.style.whiteSpace = 'pre-line';
      if (bpm) b.appendChild(button('Поставить темп в сетку', 'w', () => {
        const v = Math.max(40, Math.min(240, Math.round(bpm)));
        commit('Темп сетки', () => { S.p.grid = { ...(S.p.grid || { off: 0, beats: 4, metro: false }), bpm: v, on: true, off: +c.at.toFixed(3) }; });
        api.close(); toast('Сетка: ' + v + ' уд/мин');
      }));
    }, 40);
  });
}
function addSilenceSheet() {
  let len = 1;
  openSheet('Добавить тишину', (b, api) => {
    const s = slider({ label: 'Длина', min: 0.1, max: 30, step: 0.1, value: len, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => { len = v; } });
    b.appendChild(s);
    b.appendChild(seg([[0.5, '0,5 с'], [1, '1 с'], [2, '2 с'], [5, '5 с']], null, (v) => { len = v; s.set(v); }));
    const n = document.createElement('div'); n.className = 'note';
    n.textContent = tt('Вставляется на месте курсора: клип под курсором делится, всё правее сдвигается.'); b.appendChild(n);
    b.appendChild(button('Вставить', 'w', () => { commit('Тишина ' + len.toFixed(1) + ' с', () => M.insertGap(S.p, S.playhead, len)); api.close(); }));
  });
}
function chaptersSheet() {
  const T = M.total(S.p); if (!T) { toast('Нечего экспортировать'); return; }
  const cuts = [0, ...S.p.markers.filter((m) => m > 0.05 && m < T - 0.05), T];
  if (cuts.length < 3) { toast('Поставьте маркеры: они станут границами глав'); return; }
  pause();
  openSheet('Главы в ZIP', (b, api) => {
    const n = document.createElement('div'); n.className = 'note';
    n.textContent = tt('Проект режется по маркерам на файлы. Глав: ') + (cuts.length - 1) + tt('. Формат — из настроек экспорта: ') + S.settings.fmt.toUpperCase() + '.';
    b.appendChild(n);
    const st = document.createElement('div'); st.className = 'note'; st.style.display = 'none'; b.appendChild(st);
    b.appendChild(button('Создать ZIP', 'w', async () => {
      const token = { cancelled: false }, files = [], base = (S.p.name || 'Волна').replace(/[\\/:*?"<>|]+/g, '');
      st.style.display = '';
      try {
        for (let i = 0; i < cuts.length - 1; i++) {
          st.textContent = tt('Глава ') + (i + 1) + ' / ' + (cuts.length - 1) + '…';
          const blob = await doExport(() => {}, token, [cuts[i], cuts[i + 1]]);
          if (!blob) return;
          files.push({ name: String(i + 1).padStart(2, '0') + ' ' + base + '.' + S.settings.fmt, data: new Uint8Array(await blob.arrayBuffer()) });
        }
        const zip = X.zipStore(files);
        st.textContent = tt('Готово · ') + fmtBytes(zip.size);
        b.appendChild(button('Сохранить / Поделиться', 'w', () => saveBlob(zip, base + ' (главы).zip')));
      } catch (e) { console.error(e); st.textContent = tt('Не удалось создать файл. Попробуйте короче проект или формат WAV.'); }
    }));
  });
}

/* ---------- ритм: сетка, метроном, тап-темп ---------- */
function rhythmSheet() {
  const base = () => S.p.grid || { on: false, bpm: 120, off: 0, beats: 4, metro: false };
  const set = (label, patch, key) => commit(label, () => { S.p.grid = { ...base(), ...patch }; }, key);
  const taps = [];
  openSheet('Ритм', (b, api) => {
    const g = base();
    b.appendChild(toggleRow('Сетка', g.on, (v) => set('Сетка', { on: v })));
    b.appendChild(toggleRow('Метроном при воспроизведении', g.metro, (v) => set('Метроном', { metro: v })));
    const bpm = slider({ label: 'Темп', min: 40, max: 240, step: 1, value: g.bpm, fmt: (v) => v + ' уд/мин', onChange: (v) => set('Темп сетки', { bpm: v, on: true }, 'bpm') });
    b.appendChild(bpm);
    b.appendChild(button('Тап-темп: нажимайте в такт', '', () => {
      const now = Date.now();
      if (taps.length && now - taps[taps.length - 1] > 2000) taps.length = 0;
      taps.push(now); if (taps.length > 8) taps.shift();
      if (taps.length >= 3) {
        const iv = (taps[taps.length - 1] - taps[0]) / (taps.length - 1), v = Math.max(40, Math.min(240, Math.round(60000 / iv)));
        bpm.set(v); set('Темп сетки', { bpm: v, on: true }, 'bpm');
      }
    }));
    b.appendChild(button('Начало такта — на курсоре', '', () => { set('Начало такта', { off: +S.playhead.toFixed(3), on: true }); toast('Такт начинается на ' + fmt(S.playhead)); }));
    const f = document.createElement('div'); f.className = 'fld'; f.innerHTML = `<div class="lb"><span>${tt('Долей в такте')}</span></div>`;
    f.appendChild(seg([[3, '3'], [4, '4'], [6, '6']], g.beats || 4, (v) => set('Размер', { beats: v })));
    b.appendChild(f);
    const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Клипы, края и курсор прилипают к долям, пока включены «Сетка» и «Магнит».'); b.appendChild(n);
  });
}

/* ---------- автоматизация громкости дорожки ---------- */
function autoSheet(trId) {
  const t = M.trackById(S.p, trId); if (!t) return;
  openSheet('Громкость по времени', (b) => {
    const cv = document.createElement('canvas');
    cv.style.cssText = 'width:100%;height:170px;display:block;background:rgba(0,0,0,.35);border-radius:12px;touch-action:none';
    b.appendChild(cv);
    const note = document.createElement('div'); note.className = 'note';
    note.textContent = tt('Нажмите, чтобы добавить точку. Тяните точки, чтобы менять громкость всей дорожки во времени.'); b.appendChild(note);
    const d = Math.min(2, devicePixelRatio || 1), r = cv.getBoundingClientRect(), MAXV = 2, T = Math.max(M.total(S.p), 1);
    cv.width = Math.round(r.width * d); cv.height = Math.round(170 * d);
    let sel = null, drag = null;
    const X = (s) => s / T * cv.width, Y = (v) => (1 - v / MAXV) * cv.height;
    const sort = () => t.env.sort((x, y) => x[0] - y[0]);
    const draw = () => {
      const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      g.fillStyle = 'rgba(255,255,255,.14)';
      for (const c of S.p.clips) if (c.tr === t.id) g.fillRect(X(c.at), cv.height * 0.3, Math.max(1, X(M.dur(c))), cv.height * 0.4);
      g.strokeStyle = 'rgba(255,255,255,.25)'; g.setLineDash([4 * d, 4 * d]); g.lineWidth = d;
      g.beginPath(); g.moveTo(0, Y(1)); g.lineTo(cv.width, Y(1)); g.stroke(); g.setLineDash([]);
      g.strokeStyle = 'rgba(255,255,255,.5)'; g.beginPath(); g.moveTo(X(S.playhead), 0); g.lineTo(X(S.playhead), cv.height); g.stroke();
      const e = t.env || [];
      g.strokeStyle = '#fff'; g.lineWidth = 2.5 * d; g.beginPath(); g.moveTo(0, Y(M.interp(e, 0)));
      for (const q of e) g.lineTo(X(q[0]), Y(q[1]));
      g.lineTo(cv.width, Y(M.interp(e, T))); g.stroke();
      for (const q of e) { g.beginPath(); g.arc(X(q[0]), Y(q[1]), (q === sel ? 9 : 7) * d, 0, 7); g.fillStyle = q === sel ? '#fff' : '#111'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2 * d; g.stroke(); }
      del.disabled = !sel;
    };
    const pos = (ev) => { const rr = cv.getBoundingClientRect(); return [clamp((ev.clientX - rr.left) / rr.width, 0, 1), clamp((ev.clientY - rr.top) / rr.height, 0, 1), rr]; };
    cv.onpointerdown = (ev) => {
      cv.setPointerCapture(ev.pointerId);
      const [px, py, rr] = pos(ev); drag = { snap: M.snapshot(S.p) }; t.env = t.env || [];
      let hit = null, bd = 22;
      for (const q of t.env) { const dd = Math.hypot(q[0] / T * rr.width - px * rr.width, (1 - q[1] / MAXV) * rr.height - py * rr.height); if (dd < bd) { bd = dd; hit = q; } }
      if (!hit) { hit = [px * T, clamp((1 - py) * MAXV, 0, MAXV)]; t.env.push(hit); sort(); }
      sel = hit; draw();
    };
    cv.onpointermove = (ev) => {
      if (!drag || !sel) return;
      const [px, py] = pos(ev); sel[0] = px * T;
      let v = clamp((1 - py) * MAXV, 0, MAXV); if (Math.abs(v - 1) < 0.05) v = 1; sel[1] = v; sort(); draw();
    };
    cv.onpointerup = cv.onpointercancel = () => { if (!drag) return; const sn = drag.snap; drag = null; if (hist.record(S.p, 'Автоматизация громкости', sn)) afterChange(); };
    const del = button('Удалить точку', '', () => {
      if (!sel) return; const sn = M.snapshot(S.p);
      t.env = t.env.filter((q) => q !== sel); if (!t.env.length) delete t.env; sel = null; hist.record(S.p, 'Удаление точки', sn); afterChange(); draw();
    });
    const rst = button('Сбросить', '', () => { if (!t.env) return; const sn = M.snapshot(S.p); delete t.env; sel = null; hist.record(S.p, 'Сброс автоматизации', sn); afterChange(); draw(); });
    const row = document.createElement('div'); row.className = 'row2'; row.append(del, rst); b.appendChild(row);
    draw();
  });
}

/* ---------- спектрограмма ---------- */
function spectroSheet() {
  const c = selClip(); if (!c) return;
  const s = S.sources.get(c.src); if (!s) return;
  openSheet('Спектр', (b) => {
    const cv = document.createElement('canvas');
    cv.style.cssText = 'width:100%;height:220px;display:block;background:#000;border-radius:12px';
    b.appendChild(cv);
    const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Время слева направо, частота снизу вверх. Чем ярче, тем громче. Видны гул, шипение, голос и инструменты.'); b.appendChild(n);
    requestAnimationFrame(() => {
      const d = Math.min(2, devicePixelRatio || 1), W = Math.round(cv.getBoundingClientRect().width * d) || 600, H = Math.round(220 * d);
      cv.width = W; cv.height = H;
      const { img, fmin, fmax } = spectrogram(s.buffer.getChannelData(0), s.buffer.sampleRate, c.start, c.end, W, H);
      const g = cv.getContext('2d'); g.putImageData(new ImageData(img, W, H), 0, 0);
      g.font = `${11 * d}px sans-serif`; g.fillStyle = 'rgba(255,255,255,.85)'; g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = d;
      for (const f of [100, 1000, 10000]) {
        const y = (1 - Math.log(f / fmin) / Math.log(fmax / fmin)) * (H - 1);
        g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
        g.fillText(f >= 1000 ? f / 1000 + 'k' : f, 4 * d, y - 3 * d);
      }
    });
  });
}

/* ---------- шумодав, название, масштаб ---------- */
function denoiseSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const s = S.sources.get(c.src); if (!s) return;
  let strength = 0.6, working = false;
  openSheet('Шумодав', (b, api) => {
    b.appendChild(slider({ label: 'Сила', min: 0.1, max: 1, step: 0.05, value: strength, fmt: (v) => Math.round(v * 100) + '%', onInput: (v) => { strength = v; } }));
    const n = document.createElement('div'); n.className = 'note';
    n.textContent = tt('Убирает ровный фоновый шум (гул, шипение). Лучше всего работает, если в записи есть паузы, где слышен только шум. Слишком большая сила даёт «водянистый» звук.');
    b.appendChild(n);
    b.appendChild(button('Применить', 'w', async () => {
      if (working) return; working = true;
      try {
        const buf = s.buffer, sr = buf.sampleRate;
        const i0 = Math.max(0, Math.floor(c.start * sr)), i1 = Math.min(buf.length, Math.ceil(c.end * sr));
        const chs = []; for (let k = 0; k < buf.numberOfChannels; k++) chs.push(buf.getChannelData(k).slice(i0, i1));
        busy('Обрабатываю… 0%');
        const out = await denoise(chs, strength, (v) => busy(tt('Обрабатываю… ') + Math.round(v * 100) + '%'));
        const nb = E.ctx().createBuffer(out.length, out[0].length, sr);
        out.forEach((d, k) => nb.copyToChannel(d, k));
        const id = uid('s'), name = s.name + ' ✦';
        S.sources.set(id, { buffer: nb, peaks: E.makePeaks(nb), name });
        S.p.assets[id] = { name, dur: nb.duration, size: out[0].length * 4 };
        try { await DB.putAsset({ id, name, type: 'audio/wav', data: E.encodeWav(nb) }); } catch (e) {}
        busy(false); api.close();
        const off = c.start;
        commit('Шумодав', () => { if (c.env) c.env = c.env.map((q) => [Math.max(0, q[0] - off), q[1]]); c.src = id; c.end = c.end - c.start; c.start = 0; });
      } catch (e) { console.error(e); busy(false); toast('Не удалось обработать клип'); working = false; }
    }));
  });
}
async function renameClip() {
  const c = selClip(); if (!c) return;
  const cur = c.name || (S.sources.get(c.src) || {}).name || '';
  const v = await promptDlg('Название клипа', cur);
  if (v) commit('Название клипа', () => { c.name = v; });
}
function fitRange(a, b) {
  const W = $('scroller').clientWidth || 300;
  if (b - a < 0.05) { toast('Пока нечего вписывать'); return; }
  pause();
  S.playhead = (a + b) / 2;
  tl.setPps(W * 0.9 / (b - a));
  $('tNow').textContent = fmt(S.playhead);
}

/* ---------- тон и темп (без чужих библиотек: WSOLA + передискретизация) ---------- */
function pitchSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  const s = S.sources.get(c.src); if (!s) return;
  let tempo = 1, semis = 0, busyNow = false;
  openSheet('Тон и темп', (b, api) => {
    b.appendChild(slider({ label: 'Темп (тон сохраняется)', min: 0.5, max: 2, step: 0.05, value: 1, fmt: (v) => v.toFixed(2) + '×', onInput: (v) => { tempo = v; chk(); } }));
    b.appendChild(slider({ label: 'Тон', min: -12, max: 12, step: 1, value: 0, fmt: (v) => (v > 0 ? '+' : '') + v + ' пт', onInput: (v) => { semis = v; chk(); } }));
    const n = document.createElement('div'); n.className = 'note'; n.textContent = tt('Результат считается заново и сохраняется как новый звук. Для речи и музыки хорошо работает в пределах ±30% и ±5 полутонов.'); b.appendChild(n);
    const go = button('Применить', 'w', async () => {
      if (busyNow) return; busyNow = true; go.disabled = true;
      try {
        const buf = s.buffer, sr = buf.sampleRate;
        const i0 = Math.max(0, Math.floor(c.start * sr)), i1 = Math.min(buf.length, Math.ceil(c.end * sr));
        const chs = []; for (let k = 0; k < buf.numberOfChannels; k++) chs.push(buf.getChannelData(k).slice(i0, i1));
        busy('Обрабатываю… 0%');
        const out = await retune(chs, sr, tempo, semis, (v) => busy(tt('Обрабатываю… ') + Math.round(v * 100) + '%'));
        const nb = E.ctx().createBuffer(out.length, out[0].length, sr);
        out.forEach((d, k) => nb.copyToChannel(d, k));
        const id = uid('s'), name = s.name + ' ♪';
        S.sources.set(id, { buffer: nb, peaks: E.makePeaks(nb), name });
        S.p.assets[id] = { name, dur: nb.duration, size: out[0].length * 4 };
        try { await DB.putAsset({ id, name, type: 'audio/wav', data: E.encodeWav(nb) }); } catch (e) {}
        const k0 = (c.end - c.start) ? nb.duration / (c.end - c.start) : 1; // коэффициент длины источника
        busy(false); api.close();
        commit('Тон и темп', () => {
          const old = M.dur(c);
          if (c.env) c.env = c.env.map((q) => [Math.max(0, (q[0] - c.start) * k0), q[1]]);
          c.src = id; c.start = 0; c.end = nb.duration;
          const diff = M.dur(c) - old;
          for (const x of S.p.clips) if (x !== c && x.tr === c.tr && x.at >= c.at + old - 1e-3) x.at += diff;
        });
      } catch (e) { console.error(e); busy(false); toast('Не удалось обработать клип'); busyNow = false; go.disabled = false; }
    });
    const chk = () => { go.disabled = Math.abs(tempo - 1) < 1e-6 && semis === 0; };
    b.appendChild(go); chk();
  });
}

/* ---------- реверс и скорость ---------- */
async function reverse() {
  const c = selClip(); if (!c || !guard(c)) return;
  const s = S.sources.get(c.src); if (!s) return;
  busy('Разворачиваю…');
  try {
    await new Promise((r) => setTimeout(r, 30));
    const b = s.buffer, sr = b.sampleRate;
    const i0 = Math.max(0, Math.floor(c.start * sr)), i1 = Math.min(b.length, Math.ceil(c.end * sr)), n = Math.max(1, i1 - i0);
    const nb = E.ctx().createBuffer(b.numberOfChannels, n, sr);
    for (let ch = 0; ch < b.numberOfChannels; ch++) {
      const src = b.getChannelData(ch), dst = nb.getChannelData(ch);
      for (let k = 0; k < n; k++) dst[k] = src[i1 - 1 - k];
    }
    const id = uid('s'), name = s.name + ' ◂';
    S.sources.set(id, { buffer: nb, peaks: E.makePeaks(nb), name });
    S.p.assets[id] = { name, dur: nb.duration, size: n * 4 };
    try { await DB.putAsset({ id, name, type: 'audio/wav', data: E.encodeWav(nb) }); } catch (e) {}
    commit('Реверс', () => { if (c.env) c.env = c.env.map((q) => [c.end - q[0], q[1]]).sort((x, y) => x[0] - y[0]); c.src = id; c.start = 0; c.end = nb.duration; [c.fi, c.fo] = [c.fo, c.fi]; });
  } finally { busy(false); }
}
function speedSheet() {
  const c = selClip(); if (!c || !guard(c)) return;
  openSheet('Скорость', (b, api) => {
    const apply = (v) => { commit('Скорость', () => M.setRate(S.p, c, v), 'rate'); };
    const s = slider({ label: 'Скорость (тон меняется вместе с ней)', min: 0.25, max: 3, step: 0.05, value: M.rate(c), fmt: (v) => v.toFixed(2) + '×', onChange: apply });
    b.appendChild(s);
    const row = document.createElement('div'); row.className = 'row2';
    for (const v of [0.5, 1, 1.5, 2]) row.appendChild(button(v + '×', 'sm', () => { apply(v); s.set(v); }));
    b.appendChild(row);
  }, null, { clear: true });
}

/* ---------- запись с микрофона ---------- */
async function recordSheet() {
  if (!navigator.mediaDevices || !window.MediaRecorder) { toast('Запись не поддерживается в этом браузере'); return; }
  const trk = curTrack();
  if (trk.lock) { toast('Дорожка заблокирована'); return; }
  pause();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
  catch (e) { toast('Нет доступа к микрофону — разрешите его в настройках браузера'); return; }
  const rec = new MediaRecorder(stream), parts = [], t0 = Date.now();
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  let stopped = false, discard = false, timer = 0;
  const finish = async () => {
    clearInterval(timer); stream.getTracks().forEach((x) => x.stop());
    if (discard || !parts.length) return;
    const blob = new Blob(parts, { type: rec.mimeType || 'audio/mp4' });
    const f = new File([blob], tt('Запись ') + new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) + '.' + (/webm/.test(blob.type) ? 'webm' : 'm4a'), { type: blob.type });
    await addFiles([f]);
  };
  rec.onstop = finish;
  const stop = (d) => { if (stopped) return; stopped = true; discard = !!d; if (rec.state !== 'inactive') rec.stop(); };
  openSheet('Запись', (b, api) => {
    b.innerHTML = '<div class="fld" style="text-align:center"><div id="recT" style="font-size:34px;font-weight:600;font-variant-numeric:tabular-nums">0:00</div><div class="note">' + tt('Запись встанет на дорожку ') + (S.p.tracks.indexOf(trk) + 1) + tt(' в позицию курсора') + '</div></div>';
    const st = button('Остановить и добавить', 'w', () => { stop(false); api.close(); });
    b.append(st, button('Отмена', '', () => { stop(true); api.close(); }));
    timer = setInterval(() => { const el = $('recT'); if (el) el.textContent = fmtSec((Date.now() - t0) / 1000); }, 250);
  }, () => stop(true), { modal: true });
  rec.start();
}

/* ---------- резервная копия: файл .volna = [4 байта длины][JSON-заголовок][аудиофайлы подряд] ---------- */
async function backupProject() {
  busy('Собираю копию…');
  try {
    save.flush();
    const ids = [...new Set(S.p.clips.map((c) => c.src))], metas = [], blobs = [];
    for (const id of ids) {
      const a = await DB.getAsset(id);
      if (!a) continue;
      metas.push({ id, name: a.name, type: a.type || '', size: a.data.size }); blobs.push(a.data);
    }
    const head = new TextEncoder().encode(JSON.stringify({ v: 1, project: S.p, assets: metas }));
    const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, head.length);
    const blob = new Blob([len, head, ...blobs], { type: 'application/octet-stream' });
    busy(false);
    await saveBlob(blob, (S.p.name || 'Волна').replace(/[\\/:*?"<>|]+/g, '') + '.volna');
  } catch (e) { console.error(e); toast('Не удалось сохранить копию'); } finally { busy(false); }
}
async function restoreProject(file) {
  busy('Открываю копию…');
  try {
    const buf = file;
    const n = new DataView(await buf.slice(0, 4).arrayBuffer()).getUint32(0);
    const head = JSON.parse(new TextDecoder().decode(await buf.slice(4, 4 + n).arrayBuffer()));
    if (!head || head.v !== 1 || !head.project) throw new Error('format');
    let off = 4 + n;
    for (const m of head.assets) {
      await DB.putAsset({ id: m.id, name: m.name, type: m.type, data: buf.slice(off, off + m.size, m.type) });
      off += m.size;
    }
    const p = head.project; p.id = uid('p'); p.name = p.name + ' (из файла)'; p.updated = Date.now();
    await DB.putProject(p);
    busy(false);
    await openProject(p.id);
    toast('Проект открыт');
  } catch (e) { console.error(e); toast('Это не файл проекта «Волны»'); } finally { busy(false); }
}

/* ---------- подсказки ---------- */
const TOUR = [
  ['Добро пожаловать в Волну', 'Три режима в одном приложении: «Звук», «Фото» и «Видео». Переключайте их вверху главного экрана. Всё работает на вашем устройстве, без интернета.', 'hub'],
  ['Добавьте звук', 'Нажмите «Добавить» и выберите аудио (mp3, wav, m4a…) или запишите голос кнопкой «Запись».', 'wave'],
  ['Курсор по центру', 'Листайте дорожки пальцем — белая линия стоит на месте. Двумя пальцами меняйте масштаб.', 'touch'],
  ['Правка клипа', 'Нажмите на клип: его можно двигать, обрезать за белые края и настраивать внизу. Двойной тап разрежет клип по курсору.', 'clip'],
  ['Маркеры и дорожки', 'Удерживайте палец на пустом месте дорожки — появится маркер. Дорожек несколько: клипы можно переносить между ними.', 'marker'],
  ['Фото и видео', 'Фоторедактор: свет, цвет по шкале, кривые, фильтры, текст и наклейки. Видеоредактор: дорожки как в звуке, переходы, слои, субтитры.', 'video'],
  ['Всё сохраняется', 'Проект сохраняется сам. Ошибиться не страшно: есть отмена. Подсказки всегда можно открыть в настройках на главном экране.', 'save'],
];
function showTour() { return tourDlg(TOUR).then(() => { try { localStorage.setItem('volna.tour', '1'); } catch (e) {} }); }

/* ---------- проекты ---------- */
async function openProject(id) {
  pause();
  busy('Открываю проект…');
  try {
    const p = await DB.getProject(id);
    if (!p) throw new Error('нет проекта');
    S.p = p; S.sources = new Map(); hist.reset();
    const missing = [];
    for (const sid of new Set(p.clips.map((c) => c.src))) {
      try {
        const a = await DB.getAsset(sid);
        const ab = await a.data.arrayBuffer();
        const buffer = await E.decode(ab);
        S.sources.set(sid, { buffer, peaks: E.makePeaks(buffer), name: a.name });
      } catch (e) { missing.push(sid); }
    }
    if (missing.length) {
      p.clips = p.clips.filter((c) => !missing.includes(c.src));
      toast('Часть файлов не найдена и убрана из проекта', null, null, 5000);
    }
    S.sel = null; S.cur = p.tracks[0].id; S.playhead = 0;
    try { localStorage.setItem('volna.last', id); } catch (e) {}
    refresh();
  } finally { busy(false); }
}
async function newProject() {
  pause(); save.flush();
  let n = 1;
  try { n = (await DB.listProjects()).length + 1; } catch (e) {}
  const p = M.newProject(tt('Проект ') + n); p.kind = 'audio';
  try { await DB.putProject(p); } catch (e) {}
  S.p = p; S.sources = new Map(); hist.reset();
  S.sel = null; S.cur = p.tracks[0].id; S.playhead = 0;
  try { localStorage.setItem('volna.last', p.id); } catch (e) {}
  if (tl) refresh();
}
async function deleteProject(id) {
  const all = await DB.listProjects();
  const me = all.find((p) => p.id === id);
  const keep = new Set();
  for (const p of all) if (p.id !== id) Object.keys(p.assets || {}).forEach((k) => keep.add(k));
  if (me) for (const k of Object.keys(me.assets || {})) if (!keep.has(k)) await DB.delAsset(k);
  await DB.delProject(id);
}
async function rename() {
  const v = await promptDlg('Название проекта', S.p.name);
  if (v) { S.p.name = v; save(); updateUi(); }
}
async function startup(forceNew) {
  let id = null;
  try { id = localStorage.getItem('volna.last'); } catch (e) {}
  try {
    const list = (await DB.listProjects()).filter((p) => !p.kind || p.kind === 'audio');
    const target = !forceNew && (list.find((p) => p.id === id) || list.sort((a, b) => b.updated - a.updated)[0]);
    if (target) { await openProject(target.id); return; }
  } catch (e) {}
  await newProject();
  if (tl) refresh();
}

/* ---------- ввод ---------- */
$('bPlay').onclick = toggle;
$('bStart').onclick = () => { pause(); seek(0); };
$('bUndo').onclick = undo;
$('bRedo').onclick = redo;
$('bExp').innerHTML = ic('share').replace(/#i-(\w+)/, '#i-$1-k'); $('bExp').setAttribute('aria-label', tt('Экспорт'));
$('bExp').onclick = exportSheet;
$('bProj').onclick = () => { pause(); save.flush(); home.show(); };
$('pName').onclick = rename;
$('volnaFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { closeSheet(true); restoreProject(f).then(() => { if (home.visible()) enter(); }); } };
$('bEmptyAdd').onclick = () => $('file').click();
$('file').onchange = (e) => { const f = e.target.files; addFiles(f).finally(() => { e.target.value = ''; }); };
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });

document.addEventListener('keydown', (e) => {
  if (/INPUT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range') return;
  if (e.target.tagName === 'BUTTON' && e.key === ' ') return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && k === 'y') { e.preventDefault(); redo(); }
  else if (mod && k === 'c') { copy(); }
  else if (mod && k === 'v') { paste(); }
  else if (mod && k === 'd') { e.preventDefault(); dup(); }
  else if (mod) return;
  else if (e.key === ' ') { e.preventDefault(); toggle(); }
  else if (k === 's' || k === 'ы') split();
  else if (k === 'm' || k === 'ь') marker();
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); del(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); pause(); seek(S.playhead - (e.shiftKey ? 1 : 0.1)); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); pause(); seek(S.playhead + (e.shiftKey ? 1 : 0.1)); }
  else if (e.key === 'Home') { pause(); seek(0); }
  else if (e.key === 'End') { pause(); seek(M.total(S.p)); }
  else if (e.key === '[') jumpMarker(-1);
  else if (e.key === ']') jumpMarker(1);
  else if (e.key === '+' || e.key === '=') tl.setPps(S.pps * 1.25);
  else if (e.key === '-') tl.setPps(S.pps / 1.25);
  else if (e.key === 'Escape') { if (sheetOpen()) closeSheet(); else { S.sel = null; tl.markSel(); updateUi(); } }
});

/* ---------- запуск ---------- */
initLang(S.settings.lang);
hydrate();
translateDom();
tl = createTimeline(S, {
  onScrub(t, fromUi) {
    const was = E.isPlaying();
    if (was && !fromUi) pause();
    S.playhead = clamp(t, 0, M.total(S.p));
    $('tNow').textContent = fmt(S.playhead);
    if (fromUi) { tl.setPlayhead(S.playhead); if (was) E.play(S.p, S.sources, S.playhead); }
  },
  onSelect(id, quiet) {
    if (S.multiMode) { if (id) { S.multi.has(id) ? S.multi.delete(id) : S.multi.add(id); tl.markSel(); updateUi(); } return; }
    S.sel = id;
    const c = selClip();
    if (c) S.cur = c.tr;
    tl.markSel(); updateUi();
    if (!quiet) { /* тап по пустому месту снимает выбор */ }
  },
  onDouble(id) { S.sel = id; const c = selClip(); if (c) S.cur = c.tr; tl.markSel(); split(); },
  onLongPress(t) {
    pause(); seek(t);
    commit('Маркер', () => { if (!S.p.markers.some((m) => Math.abs(m - S.playhead) < 0.15)) M.toggleMarker(S.p, S.playhead); });
    toast('Маркер на ' + fmt(S.playhead), 'Убрать', undo);
  },
  onTrack: (id) => trackSheet(id),
  onTrackTap(id) { S.cur = id; },
  onMute(id) { const t = M.trackById(S.p, id); commit(t.mute ? 'Звук включён' : 'Звук выключен', () => { t.mute = !t.mute; }); },
  onAddTrack: addTrack,
  onChange(label, before) { if (hist.record(S.p, label, before)) afterChange(); else refresh(); },
  multi: () => S.multiMode,
  locked, onLocked: () => toast('Дорожка заблокирована'),
  onZoom() {},
});
window.__volna = { S, hist, M, E, commit, seek, split, addFiles, play, pause, tl };
/* ---------- фоторедактор ---------- */
const photo = createPhoto({ DB, uid, saveBlob, goHome: () => home.show() });
const onPhoto = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { home.hide(); photo.create(f); } };
$('imgFile').onchange = onPhoto; $('camFile').onchange = onPhoto;
const video = createVideo({ DB, uid, saveBlob, goHome: () => home.show() });
$('vidFile').onchange = $('vcamFile').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (!fs.length) return; if (video.isOpen()) video.addFiles(fs); else { home.hide(); video.create(fs); } };
$('musFile').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length && video.isOpen()) video.addFiles(fs); };
$('ovFile').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length && video.isOpen()) video.addOverlay(fs); };
window.__video = video;

/* ---------- главный экран ---------- */
const home = createHome({
  list: () => DB.listProjects(),
  current: () => (S.p && S.p.id),
  usage: () => DB.usage(), bytes: fmtBytes, lang: () => S.settings.lang || 'auto',
  setLang: (v) => { S.settings.lang = v; saveSettings(); save.flush(); location.reload(); },
  tour: () => { home.hide(); showTour(); },
  restore: () => $('volnaFile').click(),
  async open(id) {
    save.flush();
    const pr = await DB.getProject(id);
    if (pr && pr.kind === 'photo') { home.hide(); await photo.open(pr); return; }
    if (pr && pr.kind === 'video') { home.hide(); await video.open(pr); return; }
    if (!S.p || S.p.id !== id) await openProject(id);
    enter();
  },
  pickPhoto: () => $('imgFile').click(), camera: () => $('camFile').click(),
  pickVideo: () => $('vidFile').click(), cameraVideo: () => $('vcamFile').click(),
  async create(rec) {
    save.flush();
    if (S.p && !S.p.clips.length) { S.p.updated = Date.now(); save(); refresh(); } else await newProject();
    enter(); if (rec) setTimeout(recordSheet, 350);
  },
  async rename(id, name) { const p = await DB.getProject(id); if (!p) return; p.name = name; p.updated = Date.now(); await DB.putProject(p); if (S.p && S.p.id === id) { S.p.name = name; updateUi(); } },
  async dup(id) { const p = await DB.getProject(id); if (!p) return; const c = JSON.parse(JSON.stringify(p)); c.id = uid('p'); c.name = p.name + tt(' (копия)'); c.created = c.updated = Date.now(); await DB.putProject(c); },
  async del(id) { await deleteProject(id); if (S.p && S.p.id === id) await startup(true); },
});
function enter() {
  home.hide(); updateUi(); refresh();
  let seen = '1'; try { seen = localStorage.getItem('volna.tour'); } catch (e) {}
  if (!seen) setTimeout(showTour, 400);
}
startup().then(() => { updateUi(); DB.persist(); home.show(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
