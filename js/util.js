export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const uid = (p = 'i') => p + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 7);
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function fmt(t) {
  t = Math.round(Math.max(0, t) * 10) / 10;
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
}
export function fmtSec(t) {
  t = Math.round(Math.max(0, t));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}
export function fmtBytes(n) {
  const en = typeof document !== 'undefined' && document.documentElement.lang === 'en';
  const U = en ? ['KB', 'MB', 'GB'] : ['КБ', 'МБ', 'ГБ'];
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' ' + U[0];
  if (n < 1024 ** 3) return (n / 1024 / 1024).toFixed(n < 1e7 ? 1 : 0) + ' ' + U[1];
  return (n / 1024 ** 3).toFixed(1) + ' ' + U[2];
}
export function debounce(fn, ms) {
  let t = 0, args = [];
  const d = (...a) => { args = a; clearTimeout(t); t = setTimeout(() => { t = 0; fn(...args); }, ms); };
  d.flush = () => { if (t) { clearTimeout(t); t = 0; fn(...args); } };
  return d;
}
