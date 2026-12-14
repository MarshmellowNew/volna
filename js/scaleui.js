/* Ползунок со шкалой: подпись, значение, риска нуля, цветная дорожка. Нажатие на значение возвращает ноль. */
import { t as tt } from './i18n.js';
export function scaleSlider({ label, min, max, step = 1, value, grad, center = 0, fmt, onInput, onChange }) {
    const d = document.createElement('div'); d.className = 'sc';
    d.innerHTML = `<div class="lb"><span></span><b></b></div><div class="trk" style="--g:${grad || 'linear-gradient(90deg,#2c2c30,#4a4a50)'}"><input type="range" min="${min}" max="${max}" step="${step}"><i class="mid" style="left:${(center - min) / (max - min) * 100}%"></i></div>`;
    d.querySelector('span').textContent = tt(label);
    const inp = d.querySelector('input'), out = d.querySelector('b');
    const f = fmt || ((v) => (v > 0 ? '+' + v : String(v)));
    const show = () => { out.textContent = f(+inp.value); out.classList.toggle('mod', +inp.value !== center); };
    inp.value = value; show();
    inp.setAttribute('aria-label', tt(label));
    inp.oninput = () => { show(); onInput(+inp.value); };
    inp.onchange = () => { if (onChange) onChange(+inp.value); };
    out.onclick = () => { inp.value = center; show(); onInput(center); if (onChange) onChange(center); };
    d.set = (v) => { inp.value = v; show(); };
    return d;
}
