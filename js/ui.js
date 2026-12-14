/* Мелкие UI-кирпичики: иконки, панель инструментов, листы, диалоги, тосты. */
import { $, esc } from './util.js';
import { t } from './i18n.js';

export const ic = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 32 32" aria-hidden="true"><use href="#i-${n}"/></svg>`;
export const hydrate = () => document.querySelectorAll('i[data-i]').forEach((el) => { el.outerHTML = ic(el.dataset.i); });

export function renderBar(host, items) {
  host.innerHTML = '';
  for (const it of items) {
    if (it.hide) continue;
    const b = document.createElement('button');
    b.className = 'bt' + (it.tg ? ' tg' : '') + (it.on ? ' on' : '');
    b.disabled = !!it.off;
    b.innerHTML = ic(it.icon) + `<span>${esc(t(it.label))}</span>`;
    b.setAttribute('aria-label', t(it.label));
    if (it.tg) b.setAttribute('aria-pressed', it.on ? 'true' : 'false');
    b.onclick = it.fn;
    host.appendChild(b);
  }
}

let tt = 0;
export function toast(msg, actLabel, fn, ms = 3500) {
  const el = $('toast');
  el.innerHTML = '';
  const s = document.createElement('span'); s.textContent = t(msg); el.appendChild(s);
  if (actLabel) {
    const b = document.createElement('button'); b.textContent = t(actLabel);
    b.onclick = () => { hideToast(); fn && fn(); };
    el.appendChild(b);
  }
  el.classList.add('in');
  clearTimeout(tt);
  tt = setTimeout(hideToast, ms);
}
export const hideToast = () => { clearTimeout(tt); $('toast').classList.remove('in'); };

export function busy(text) {
  const b = $('busy');
  if (text) { $('busyT').textContent = t(text); b.classList.add('on'); } else b.classList.remove('on');
}

/* ---------- листы ---------- */
let current = null;
export function closeSheet(instant) {
  if (!current) return;
  const c = current; current = null;
  c.scrim.classList.remove('in'); c.sheet.classList.remove('in');
  const done = () => { c.scrim.remove(); c.sheet.remove(); c.onClose && c.onClose(); };
  instant ? done() : setTimeout(done, 220);
}
export const sheetOpen = () => !!current;

/* build(body, api) строит содержимое; api.close() закрывает, api.title(t) меняет заголовок. */
export function openSheet(title, build, onClose, opts = {}) {
  title = t(title);
  hideToast();
  closeSheet(true);
  const host = $('sheetHost');
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  if (opts.clear) scrim.style.background = 'transparent';
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', title);
  sheet.innerHTML = `<div class="grab"></div><h3><span class="tt"></span><button class="x" aria-label="${t('Закрыть')}">${ic('close')}</button></h3><div class="sb"></div>`;
  sheet.querySelector('.tt').textContent = title;
  host.append(scrim, sheet);
  const api = {
    close: () => closeSheet(),
    title: (t) => { sheet.querySelector('.tt').textContent = t; },
    body: sheet.querySelector('.sb'),
  };
  current = { scrim, sheet, onClose };
  sheet.querySelector('.x').onclick = () => closeSheet();
  if (!opts.modal) scrim.onclick = () => closeSheet();
  // свайп вниз по ручке или заголовку закрывает лист
  let sw = null;
  const head = [sheet.querySelector('.grab'), sheet.querySelector('h3')];
  head.forEach((h) => { h.style.touchAction = 'none'; });
  const down = (e) => { if (e.target.closest('.x')) return; sw = { y: e.clientY, t: Date.now(), id: e.pointerId }; sheet.style.transition = 'none'; };
  const move = (e) => { if (!sw) return; const dy = Math.max(0, e.clientY - sw.y); sheet.style.transform = `translateY(${dy}px)`; };
  const up = (e) => {
    if (!sw) return; const dy = e.clientY - sw.y, fast = dy / Math.max(1, Date.now() - sw.t) > 0.5; sw = null;
    sheet.style.transition = ''; sheet.style.transform = '';
    if (dy > 80 || (dy > 30 && fast)) closeSheet();
  };
  head.forEach((h) => { h.addEventListener('pointerdown', down); h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up); });
  build(api.body, api);
  requestAnimationFrame(() => { scrim.classList.add('in'); sheet.classList.add('in'); });
  return api;
}

/* ---------- элементы форм ---------- */
export function slider({ label, min, max, step, value, fmt, onInput, onChange }) {
  const d = document.createElement('div');
  d.className = 'fld';
  d.innerHTML = `<div class="lb"><span>${esc(t(label))}</span><b></b></div><input type="range" min="${min}" max="${max}" step="${step}">`;
  const inp = d.querySelector('input'), out = d.querySelector('b');
  inp.value = value; out.textContent = t(fmt(+inp.value));
  inp.setAttribute('aria-label', t(label));
  inp.oninput = () => { out.textContent = t(fmt(+inp.value)); onInput && onInput(+inp.value); };
  inp.onchange = () => onChange && onChange(+inp.value);
  d.set = (v) => { inp.value = v; out.textContent = t(fmt(+inp.value)); };
  return d;
}
export function seg(options, value, onPick) {
  const d = document.createElement('div');
  d.className = 'seg';
  options.forEach(([v, l]) => {
    const b = document.createElement('button');
    b.textContent = t(l); b.className = v === value ? 'on' : '';
    b.onclick = () => { d.querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(v); };
    d.appendChild(b);
  });
  return d;
}
export function toggleRow(label, value, onPick) {
  const r = document.createElement('div');
  r.className = 'trow';
  r.innerHTML = `<span>${esc(t(label))}</span><button class="sw${value ? ' on' : ''}" role="switch" aria-checked="${!!value}" aria-label="${esc(t(label))}"></button>`;
  const sw = r.querySelector('.sw');
  sw.onclick = () => { const v = !sw.classList.contains('on'); sw.classList.toggle('on', v); sw.setAttribute('aria-checked', v); onPick(v); };
  return r;
}
export function button(text, cls, fn) {
  const b = document.createElement('button');
  b.className = 'btn ' + (cls || ''); b.textContent = t(text); b.onclick = fn;
  return b;
}

/* ---------- диалоги ---------- */
function dialog(build) {
  return new Promise((res) => {
    const host = $('sheetHost');
    const d = document.createElement('div');
    d.className = 'dlg';
    d.innerHTML = '<div class="box" role="alertdialog"></div>';
    const box = d.firstChild;
    const done = (v) => { d.remove(); res(v); };
    build(box, done);
    d.onclick = (e) => { if (e.target === d) done(null); };
    host.appendChild(d);
  });
}
export const confirmDlg = (title, text, ok = 'Удалить', danger = true) => dialog((box, done) => {
  box.innerHTML = `<h4>${esc(t(title))}</h4>${text ? `<p>${esc(t(text))}</p>` : ''}<div class="row2"></div>`;
  const r = box.querySelector('.row2');
  r.append(button('Отмена', '', () => done(false)), button(ok, danger ? 'd' : 'w', () => done(true)));
});
export const promptDlg = (title, value = '') => dialog((box, done) => {
  box.innerHTML = `<h4>${esc(t(title))}</h4><input class="tx" maxlength="60"><div class="row2"></div>`;
  const inp = box.querySelector('input'); inp.value = value;
  const ok = () => done(inp.value.trim() || null);
  box.querySelector('.row2').append(button('Отмена', '', () => done(null)), button('Готово', 'w', ok));
  inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') done(null); };
  setTimeout(() => { inp.focus(); inp.select(); }, 30);
});

/* Короткая экскурсия для новичка: стеклянные страницы с картинками, свайп и точки. */
const ART = {
  hub: '<rect x="14" y="30" width="172" height="40" rx="20"/><rect x="18" y="34" width="54" height="32" rx="16" class="f"/><circle cx="106" cy="50" r="7"/><circle cx="150" cy="50" r="7"/><rect x="30" y="86" width="140" height="22" rx="11" class="s"/>',
  wave: [14, 34, 60, 42, 76, 50, 28, 62, 38, 20].map((h, i) => `<rect x="${14 + i * 18}" y="${60 - h / 2}" width="10" height="${h}" rx="5" class="${i % 3 ? 's' : 'f'}"/>`).join(''),
  touch: '<rect x="10" y="48" width="180" height="26" rx="13" class="s"/><rect x="98" y="20" width="4" height="80" rx="2" class="f"/><circle cx="124" cy="84" r="17" class="s"/><circle cx="124" cy="84" r="6" class="f"/>',
  clip: '<rect x="20" y="28" width="160" height="64" rx="18" class="s"/>' + [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<rect x="${42 + i * 15}" y="${60 - [10, 22, 14, 28, 18, 24, 12, 8][i] / 2}" width="6" height="${[10, 22, 14, 28, 18, 24, 12, 8][i]}" rx="3" class="f"/>`).join('') + '<rect x="14" y="38" width="8" height="44" rx="4" class="f"/><rect x="178" y="38" width="8" height="44" rx="4" class="f"/>',
  marker: '<rect x="10" y="62" width="180" height="22" rx="11" class="s"/><rect x="70" y="22" width="4" height="64" rx="2" class="f"/><path d="M74 22h34l-8 12 8 12H74z" class="f"/>',
  tracks: '<rect x="14" y="20" width="110" height="24" rx="12" class="f"/><rect x="46" y="52" width="140" height="24" rx="12" class="s"/><rect x="14" y="84" width="80" height="24" rx="12" class="s"/>',
  photo: '<rect x="22" y="16" width="156" height="88" rx="22" class="s"/><circle cx="64" cy="48" r="11" class="f"/><path d="M30 96l40-36 26 22 20-16 46 30z" class="f"/>',
  video: '<rect x="22" y="22" width="156" height="76" rx="22" class="s"/><path d="M90 46l28 14-28 14z" class="f"/>' + [0, 1, 2, 3, 4, 5].map((i) => `<rect x="${30 + i * 25}" y="106" width="16" height="6" rx="3" class="s"/>`).join(''),
  save: '<circle cx="100" cy="60" r="42" class="s"/><path d="M80 60l15 15 27-30" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>',
};
export const tourDlg = (steps) => new Promise((res) => {
  const host = $('sheetHost'), d = document.createElement('div');
  d.className = 'dlg tour';
  let i = 0, x0 = null;
  const done = () => { d.remove(); res(); };
  const show = (dir) => {
    const s = steps[i], last = i === steps.length - 1;
    d.innerHTML = `<div class="box tbox ${dir || ''}" role="dialog" aria-label="${esc(t(s[0]))}">
      <svg class="tart" viewBox="0 0 200 120" aria-hidden="true">${ART[s[2]] || ART.wave}</svg>
      <h4>${esc(t(s[0]))}</h4><p>${esc(t(s[1]))}</p>
      <div class="dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div><div class="row2"></div></div>`;
    const r = d.querySelector('.row2');
    r.append(last ? button('', '', () => {}) : button('Пропустить', '', done), button(last ? 'Понятно' : 'Дальше', 'w', () => { if (last) done(); else { i++; show('nx'); } }));
    if (last) r.firstChild.remove();
  };
  d.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  d.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (dx < -50 && i < steps.length - 1) { i++; show('nx'); } else if (dx > 50 && i > 0) { i--; show('pv'); } });
  show(); host.appendChild(d);
});
