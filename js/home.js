/* Главный экран: переключатель режимов (звук / фото / видео), быстрые действия и история проектов. */
import { $, esc, fmtSec } from './util.js';
import { t as tt, LANG } from './i18n.js';
import { ic, openSheet, closeSheet, button, seg, confirmDlg, promptDlg } from './ui.js';

const MODES = [['audio', 'wave', 'Звук'], ['photo', 'photo', 'Фото'], ['video', 'film', 'Видео']];
const SOON = {
  video: { title: 'Редактор видео', text: 'Таймлайн как в звуковом редакторе: резка и склейка, скорость, переходы, титры, цвет и экспорт ролика.', items: ['Резка и склейка', 'Титры и переходы', 'Экспорт в MP4'] },
};

function seed(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1000) / 1000; }; }
/* Миниатюра проекта: клипы на дорожках, волна рисуется условно по номеру клипа. */
function thumb(p) {
  const cv = document.createElement('canvas'), W = 112, H = 72, d = 2;
  cv.width = W * d; cv.height = H * d; cv.className = 'th';
  const g = cv.getContext('2d'); g.scale(d, d);
  const T = Math.max(1, p.clips.reduce((m, c) => Math.max(m, c.at + (c.end - c.start) / (c.rate || 1)), 0));
  const rows = Math.max(2, p.tracks.length), rh = (H - 16) / rows;
  p.clips.forEach((c) => {
    const ti = Math.max(0, p.tracks.findIndex((t) => t.id === c.tr)), x = 8 + (c.at / T) * (W - 16), w = Math.max(3, ((c.end - c.start) / (c.rate || 1) / T) * (W - 16)), y = 8 + ti * rh;
    g.fillStyle = 'rgba(255,255,255,.14)'; g.beginPath(); g.roundRect ? g.roundRect(x, y + 1, w, rh - 2, 4) : g.rect(x, y + 1, w, rh - 2); g.fill();
    const r = seed(c.id); g.fillStyle = 'rgba(255,255,255,.85)';
    for (let k = x + 2; k < x + w - 2; k += 2.4) { const a = (0.25 + r() * 0.75) * (rh - 6); g.fillRect(k, y + rh / 2 - a / 2, 1.3, a); }
  });
  if (!p.clips.length) { g.fillStyle = 'rgba(255,255,255,.18)'; for (let k = 10; k < W - 10; k += 4) { g.fillRect(k, H / 2 - 1, 1.6, 2); } }
  return cv;
}

export function createHome(api) {
  const host = $('home');
  let mode = 'audio';
  try { mode = localStorage.getItem('volna.mode') || 'audio'; } catch (e) {}
  if (!SOON[mode] && mode !== 'audio' && mode !== 'photo' && mode !== 'video') mode = 'audio';

  const setMode = (m) => { mode = m; try { localStorage.setItem('volna.mode', m); } catch (e) {} render(); };

  async function render() {
    host.innerHTML = '';
    const wrap = document.createElement('div'); wrap.className = 'hwrap';
    wrap.innerHTML = `
      <div class="hhead"><svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><use href="#i-wave"/></svg>
        <div class="ht"><h1>Волна</h1><p>${tt('Звук, фото и видео в одном месте')}</p></div>
        <button class="gbtn" id="hSet" aria-label="${tt('Настройки')}">${ic('gear')}</button></div>
      <div class="modes" role="tablist"></div><div class="hbody"></div>`;
    const modes = wrap.querySelector('.modes');
    for (const [id, icon, label] of MODES) {
      const b = document.createElement('button'); b.className = 'mode' + (id === mode ? ' on' : ''); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', id === mode);
      b.innerHTML = `${ic(icon)}<span>${esc(tt(label))}</span>`;
      b.onclick = () => setMode(id); modes.appendChild(b);
    }
    host.appendChild(wrap);
    const body = wrap.querySelector('.hbody');
    wrap.querySelector('#hSet').onclick = settings;
    await projectsBody(body);
  }

  async function projectsBody(body) {
    const photo = mode === 'photo', video = mode === 'video';
    const hero = document.createElement('button'); hero.className = 'hero';
    hero.innerHTML = `<svg class="art" viewBox="0 0 240 120" aria-hidden="true">${[18, 38, 70, 52, 90, 60, 34, 76, 48, 24].map((h, i) => `<rect x="${12 + i * 22}" y="${60 - h / 2}" width="12" height="${h}" rx="6"/>`).join('')}</svg>
      <span class="plus">${ic('add')}</span><b>${tt('Новый проект')}</b><span>${tt(photo ? 'Выберите фото из галереи или снимите новое' : video ? 'Добавьте видео и фото из галереи, склейте и обработайте' : 'Добавьте музыку, голос или звук из видео')}</span>`;
    hero.onclick = () => (photo ? api.pickPhoto() : video ? api.pickVideo() : api.create(false));
    body.appendChild(hero);
    const q = document.createElement('div'); q.className = 'quick';
    for (const [icon, label, fn] of (video ? [['film', 'Из галереи', () => api.pickVideo()], ['compare', 'Снять видео', () => api.cameraVideo()], ['list', 'Как пользоваться', () => api.tour()]] : photo ? [['photo', 'Из галереи', () => api.pickPhoto()], ['compare', 'Снять на камеру', () => api.camera()], ['list', 'Как пользоваться', () => api.tour()]] : [['mic', 'Записать голос', () => api.create(true)], ['folder', 'Из файла .volna', () => api.restore()], ['list', 'Как пользоваться', () => api.tour()]])) {
      const b = document.createElement('button'); b.className = 'qk'; b.innerHTML = `${ic(icon)}<span>${esc(tt(label))}</span>`; b.onclick = fn; q.appendChild(b);
    }
    body.appendChild(q);
    let list = []; try { list = await api.list(); } catch (e) {}
    list = list.filter((p) => (p.kind || 'audio') === mode).sort((a, b) => b.updated - a.updated);
    const h = document.createElement('h2'); h.textContent = tt('Недавние проекты'); body.appendChild(h);
    const pl = document.createElement('div'); pl.className = 'plist';
    if (!list.length) pl.innerHTML = `<div class="empty">${tt('Здесь появятся ваши проекты')}</div>`;
    for (const p of list) {
      const T = video ? (p.dur || 0) : (p.clips || []).reduce((m, c) => Math.max(m, c.at + (c.end - c.start) / (c.rate || 1)), 0);
      const card = document.createElement('div'); card.className = 'pc' + (api.current() === p.id ? ' cur' : '');
      const open = document.createElement('button'); open.className = 'po';
      if (photo || video) { const im = document.createElement('img'); im.className = 'th'; im.alt = ''; im.src = p.thumb || ''; open.appendChild(im); } else open.appendChild(thumb(p));
      const info = document.createElement('div'); info.className = 'pi';
      info.innerHTML = `<b>${esc(p.name)}</b><span>${video ? fmtSec(T) + ' · ' + tt('клипов: ') + p.clips.length : photo ? p.w + '×' + p.h : fmtSec(T) + ' · ' + tt('клипов: ') + p.clips.length}</span><em>${new Date(p.updated).toLocaleDateString(LANG, { day: 'numeric', month: 'long' })}</em>`;
      open.appendChild(info); open.onclick = () => api.open(p.id);
      const more = document.createElement('button'); more.className = 'ib pm'; more.setAttribute('aria-label', tt('Действия')); more.innerHTML = ic('more');
      more.onclick = () => menu(p);
      card.append(open, more); pl.appendChild(card);
    }
    body.appendChild(pl);
  }
  function menu(p) {
    openSheet(p.name, (b, s) => {
      b.appendChild(button('Открыть', 'w', () => { s.close(); api.open(p.id); }));
      b.appendChild(button('Переименовать', '', async () => { s.close(); const v = await promptDlg('Название проекта', p.name); if (v) { await api.rename(p.id, v); render(); } }));
      b.appendChild(button('Дублировать', '', async () => { s.close(); await api.dup(p.id); render(); }));
      b.appendChild(button('Удалить', '', async () => { s.close(); if (await confirmDlg('Удалить проект?', `«${p.name}» ${tt('будет удалён без возможности восстановления.')}`)) { await api.del(p.id); render(); } }));
    });
  }
  function soonBody(body) {
    const s = SOON[mode], c = document.createElement('div'); c.className = 'soonc';
    c.innerHTML = `<div class="sart">${mode === 'photo'
      ? `<svg viewBox="0 0 200 120" aria-hidden="true"><rect x="30" y="14" width="140" height="92" rx="14"/><circle cx="68" cy="44" r="11"/><path d="M40 98l38-38 26 26 20-20 36 32z"/></svg>`
      : `<svg viewBox="0 0 200 120" aria-hidden="true"><rect x="22" y="22" width="156" height="76" rx="14"/><path d="M86 46l34 14-34 14z" class="pl"/>${[0, 1, 2, 3, 4, 5].map((i) => `<rect x="${30 + i * 25}" y="104" width="14" height="6" rx="3" class="pl"/>`).join('')}</svg>`}</div>
      <h3>${tt(s.title)}</h3><p>${tt(s.text)}</p><ul>${s.items.map((i) => `<li>${ic('check')}${esc(tt(i))}</li>`).join('')}</ul>
      <div class="note">${tt('Этот режим появится в следующих версиях. Проекты, язык и тема будут общими.')}</div>`;
    body.appendChild(c);
  }
  function settings() {
    openSheet('Настройки', (b) => {
      const lg = document.createElement('div'); lg.className = 'fld'; lg.innerHTML = `<div class="lb"><span>${tt('Язык')}</span></div>`;
      lg.appendChild(seg([['auto', 'Auto'], ['ru', 'Русский'], ['en', 'English']], api.lang(), (v) => api.setLang(v)));
      b.appendChild(lg);
      b.appendChild(button('Как пользоваться', '', () => { closeSheet(); api.tour(); }));
      const u = document.createElement('div'); u.className = 'note'; b.appendChild(u);
      api.usage().then((x) => { if (x && x.usage) u.textContent = tt('Занято на устройстве: ') + api.bytes(x.usage) + (x.quota ? tt(' из ') + api.bytes(x.quota) : '') + tt('. Всё хранится только у вас.'); });
    });
  }
  return {
    show() { closeSheet(true); document.body.classList.add('hm'); host.classList.add('on'); host.scrollTop = 0; return render(); },
    hide() { host.classList.remove('on'); document.body.classList.remove('hm'); },
    render, visible: () => host.classList.contains('on'),
  };
}
