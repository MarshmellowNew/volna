/* Волна — слоёные монохромные SVG-иконки.
   Каждая деталь рисуется слоями: мягкая тень, контур, градиентная база, верхний глянец и кромка.
   Для светлых кнопок (play, экспорт, выбор файлов) есть тёмные версии с суффиксом -k. */
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const rr = (x, y, w, h, r) =>
    `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;

  const G = {
    gW: ['#ffffff', '#c9c9cf'],
    gG: ['#b4b4bb', '#5b5b63'],
    gK: ['#2e2e33', '#000000'],
  };

  const defs =
    '<defs>' +
    Object.entries(G).map(([k, [a, b]]) =>
      `<linearGradient id="${k}" gradientUnits="userSpaceOnUse" x1="0" y1="4" x2="0" y2="29"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`).join('') +
    '<linearGradient id="gSheen" gradientUnits="userSpaceOnUse" x1="0" y1="3" x2="0" y2="17"><stop offset="0" stop-color="#fff" stop-opacity=".8"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
    '<linearGradient id="gSheenD" gradientUnits="userSpaceOnUse" x1="0" y1="3" x2="0" y2="17"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
    '<linearGradient id="gRim" gradientUnits="userSpaceOnUse" x1="0" y1="3" x2="0" y2="29"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".5" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity=".4"/></linearGradient>' +
    '<filter id="vfb" filterUnits="userSpaceOnUse" x="-4" y="-4" width="40" height="40"><feGaussianBlur stdDeviation=".9"/></filter>' +
    '</defs>';

  const LC = 'stroke-linecap="round" stroke-linejoin="round"';

  /* Плоский минималистичный стиль: без теней, бликов и обводок. */
  const FLAT = { gW: '#ffffff', gG: '#8d8d96', gK: '#18181b' };
  function part(p, dark) {
    let { d, m = 'f', g = 'gW', w = 3, o = 1 } = p;
    if (dark) g = 'gK';
    const c = FLAT[g] || '#fff';
    return m === 's'
      ? `<path d="${d}" fill="none" stroke="${c}" stroke-width="${Math.min(w, 2.6)}" ${LC} opacity="${o}"/>`
      : `<path d="${d}" fill="${c}" opacity="${o}"/>`;
  }

  const I = {
    play: [{ d: 'M11 8.4c0-1.6 1.7-2.5 3-1.7l11.3 6.9c1.3.8 1.3 2.6 0 3.4L14 24.3c-1.3.8-3 0-3-1.6z' }],
    pause: [{ d: rr(8, 7, 6, 18, 2.2) }, { d: rr(18, 7, 6, 18, 2.2) }],
    start: [
      { d: rr(7, 7, 3.6, 18, 1.8) },
      { d: 'M25.2 8.9c0-1.4-1.6-2.3-2.8-1.5L12.6 14.6c-1 .8-1 2.3 0 3.1l9.8 7.2c1.2.9 2.8 0 2.8-1.4z' },
    ],
    add: [{ d: 'M16 6a2.2 2.2 0 0 1 2.2 2.2v5.6h5.6a2.2 2.2 0 0 1 0 4.4h-5.6v5.6a2.2 2.2 0 0 1-4.4 0v-5.6H8.2a2.2 2.2 0 0 1 0-4.4h5.6V8.2A2.2 2.2 0 0 1 16 6z' }],
    cut: [
      { d: 'M11 21.5L23.5 5.5M21 21.5L8.5 5.5', m: 's', w: 3 },
      { d: 'M5.4 25.2a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0-7.2 0zM19.4 25.2a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0-7.2 0z', m: 's', w: 2.6, g: 'gG' },
    ],
    copy: [
      { d: rr(5.5, 10, 15.5, 18, 3.8), g: 'gG' },
      { d: rr(11.5, 4.5, 15.5, 18, 3.8) },
      { d: 'M15.5 10.5h7.5M15.5 15h7.5M15.5 19.5h4.5', m: 's', w: 1.9, g: 'gK', fx: false },
    ],
    paste: [
      { d: rr(6, 7, 20, 22, 4.4), g: 'gG' },
      { d: rr(11, 3.8, 10, 6.6, 2.6) },
      { d: 'M11 16.5h10M11 21.5h6.5', m: 's', w: 2, fx: false, o: 0.95 },
    ],
    trash: [
      { d: 'M12 8.2V6.6a1.8 1.8 0 0 1 1.8-1.8h4.4A1.8 1.8 0 0 1 20 6.6V8.2', m: 's', w: 2.2, g: 'gG' },
      { d: 'M8.4 13.4h15.2l-1.2 12.3a3.4 3.4 0 0 1-3.4 3.1h-6a3.4 3.4 0 0 1-3.4-3.1z' },
      { d: rr(5.5, 8.2, 21, 3.8, 1.9) },
      { d: 'M13 17.5v7.2M19 17.5v7.2', m: 's', w: 1.8, g: 'gK', fx: false, o: 0.7 },
    ],
    undo: [{ d: 'M12.5 10.5H19a6 6 0 0 1 0 12h-9M14.5 5.5l-6 5 6 5', m: 's', w: 3.2 }],
    redo: { flip: 'undo' },
    fwd: { flip: 'back' },
    share: [
      { d: 'M16 19.5v-14M10.6 10.8L16 5.4l5.4 5.4', m: 's', w: 3 },
      { d: 'M10.5 14.5H9a2.6 2.6 0 0 0-2.6 2.6v6.3A2.6 2.6 0 0 0 9 26h14a2.6 2.6 0 0 0 2.6-2.6v-6.3A2.6 2.6 0 0 0 23 14.5h-1.5', m: 's', w: 3 },
    ],
    export: [
      { d: 'M16 5.5v14M10.4 14.4L16 20l5.6-5.6', m: 's', w: 3.2 },
      { d: 'M7 20.5v2.4a3.6 3.6 0 0 0 3.6 3.6h10.8a3.6 3.6 0 0 0 3.6-3.6v-2.4', m: 's', w: 3.2 },
    ],
    zin: [
      { d: 'M14 5.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17z', m: 's', w: 2.8 },
      { d: 'M20.3 20.3l6.2 6.2', m: 's', w: 3.8, g: 'gG' },
      { d: 'M10.4 14h7.2M14 10.4v7.2', m: 's', w: 2.2, fx: false },
    ],
    zout: [
      { d: 'M14 5.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17z', m: 's', w: 2.8 },
      { d: 'M20.3 20.3l6.2 6.2', m: 's', w: 3.8, g: 'gG' },
      { d: 'M10.4 14h7.2', m: 's', w: 2.2, fx: false },
    ],
    vol: [
      { d: 'M6.5 12.6h3.8l5.4-4.5c.8-.7 2-.1 2 .9v14c0 1-1.2 1.6-2 .9l-5.4-4.5H6.5a1.5 1.5 0 0 1-1.5-1.5v-3.8a1.5 1.5 0 0 1 1.5-1.5z' },
      { d: 'M22 12.5a5 5 0 0 1 0 7M25 9.5a9 9 0 0 1 0 13', m: 's', w: 2.4, g: 'gG' },
    ],
    fin: [{ d: 'M7.7 25.5c-1.5 0-2-1.5-.9-2.5L24 8.6c1-.9 2.5-.2 2.5 1.1V24a1.5 1.5 0 0 1-1.5 1.5z' }],
    fout: { flip: 'fin' },
    spark: [
      { d: 'M15 5c.9 6.3 3.7 9.1 10 10-6.3.9-9.1 3.7-10 10-.9-6.3-3.7-9.1-10-10 6.3-.9 9.1-3.7 10-10z' },
      { d: 'M25 4c.4 2.3 1.3 3.2 3.6 3.6-2.3.4-3.2 1.3-3.6 3.6-.4-2.3-1.3-3.2-3.6-3.6 2.3-.4 3.2-1.3 3.6-3.6z', g: 'gG' },
    ],
    note: [
      { d: 'M17.2 22.4V8.5M27 20.4V6.4', m: 's', w: 2.6 },
      { d: 'M17.2 7.6l9.8-2.6v4.4l-9.8 2.6z', g: 'gG' },
      { d: 'M13.6 18.7a3.7 3.7 0 1 0 0 7.4a3.7 3.7 0 1 0 0-7.4z' },
      { d: 'M23.4 16.7a3.7 3.7 0 1 0 0 7.4a3.7 3.7 0 1 0 0-7.4z' },
    ],
    mute: [
      { d: 'M6.5 12.6h3.8l5.4-4.5c.8-.7 2-.1 2 .9v14c0 1-1.2 1.6-2 .9l-5.4-4.5H6.5a1.5 1.5 0 0 1-1.5-1.5v-3.8a1.5 1.5 0 0 1 1.5-1.5z' },
      { d: 'M21.5 12.5l6 7M27.5 12.5l-6 7', m: 's', w: 2.4, g: 'gG' },
    ],
    lock: [
      { d: 'M10.5 14V10.5a5.5 5.5 0 0 1 11 0V14', m: 's', w: 2.6, g: 'gG' },
      { d: rr(6.5, 13, 19, 14, 4) },
      { d: 'M16 18.2v3.4', m: 's', w: 2.2, g: 'gK', fx: false },
    ],
    marker: [
      { d: 'M9 5.5h14a2 2 0 0 1 2 2v19.6a.8.8 0 0 1-1.3.6L16 21.5l-7.7 6.2A.8.8 0 0 1 7 27.1V7.5a2 2 0 0 1 2-2z' },
    ],
    magnet: [
      { d: 'M7 17V14a9 9 0 0 1 18 0v3', m: 's', w: 4.6 },
      { d: rr(4.7, 17, 4.6, 7, 1.3) + rr(22.7, 17, 4.6, 7, 1.3), g: 'gG' },
    ],
    history: [
      { d: 'M6 16a10 10 0 1 0 3.2-7.3', m: 's', w: 2.8 },
      { d: 'M5.5 5.5v5h5', m: 's', w: 2.6, g: 'gG' },
      { d: 'M16 10.5V16l3.6 2.6', m: 's', w: 2.6, fx: false },
    ],
    list: [
      { d: rr(5, 7, 22, 3.6, 1.8) }, { d: rr(5, 14.2, 22, 3.6, 1.8), g: 'gG' }, { d: rr(5, 21.4, 15, 3.6, 1.8) },
    ],
    back: [{ d: 'M19.5 6.5l-9 9.5 9 9.5', m: 's', w: 3.4 }],
    check: [{ d: 'M7 16.5l6.2 6.2L25.5 9.5', m: 's', w: 3.6 }],
    close: [{ d: 'M8 8l16 16M24 8L8 24', m: 's', w: 3.2 }],
    dup: [
      { d: rr(4.5, 4.5, 15, 15, 3.6), g: 'gG' },
      { d: rr(12.5, 12.5, 15, 15, 3.6) },
    ],
    gear: [
      { d: 'M5 9h11M24 9h3M5 16h3M18 16h9M5 23h13M26 23h1', m: 's', w: 2.6, g: 'gG' },
      { d: 'M20 6a3 3 0 1 0 0.01 0zM13 13a3 3 0 1 0 0.01 0zM22 20a3 3 0 1 0 0.01 0z' },
    ],
    more: [
      { d: 'M6 13.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4zM16 13.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4zM26 13.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4z' },
    ],
    ripple: [
      { d: 'M5.5 9h8M5.5 16h8M5.5 23h8', m: 's', w: 2.8, g: 'gG' },
      { d: 'M18.5 11l5 5-5 5', m: 's', w: 3 },
    ],
    mic: [
      { d: rr(11, 4, 10, 15, 5) },
      { d: 'M7.5 14.5a8.5 8.5 0 0 0 17 0M16 23v4M11.5 27h9', m: 's', w: 2.6, g: 'gG' },
    ],
    rev: [
      { d: 'M26 11H7M12 6l-5 5 5 5', m: 's', w: 3 },
      { d: 'M6 21h19M20 16l5 5-5 5', m: 's', w: 3, g: 'gG' },
    ],
    speed: [
      { d: 'M5 23a11 11 0 1 1 22 0', m: 's', w: 3 },
      { d: 'M16 23l5-7', m: 's', w: 3, g: 'gG' },
    ],
    env: [
      { d: 'M5 23l7-11 7 7 8-13', m: 's', w: 2.8 },
      { d: 'M12 9.6a2.4 2.4 0 1 0 0 4.8a2.4 2.4 0 1 0 0-4.8zM19 16.6a2.4 2.4 0 1 0 0 4.8a2.4 2.4 0 1 0 0-4.8z', g: 'gG' },
    ],
    xfade: [
      { d: 'M5 24L27 8', m: 's', w: 3 },
      { d: 'M5 8l22 16', m: 's', w: 3, g: 'gG' },
    ],
    gap: [
      { d: rr(4, 9, 7, 14, 2.4) },
      { d: rr(21, 9, 7, 14, 2.4), g: 'gG' },
      { d: 'M14.5 16h3', m: 's', w: 2.6 },
    ],
    pitch: [
      { d: 'M11 6v14M21 6v14', m: 's', w: 3 },
      { d: 'M6 20a5 5 0 0 0 10 0M16 20a5 5 0 0 0 10 0', m: 's', w: 2.6, g: 'gG' },
      { d: 'M16 25v3', m: 's', w: 2.6 },
    ],
    denoise: [
      { d: 'M4 16h3l2-6 3 12 3-16 3 12 2-2h6', m: 's', w: 2.6 },
    ],
    edit: [
      { d: 'M6 26l1-6L21 6l5 5L12 25z' },
      { d: 'M18 9l5 5', m: 's', w: 2.2, g: 'gK', fx: false },
    ],
    up: [{ d: 'M8 20l8-8 8 8', m: 's', w: 3.2 }],
    down: [{ d: 'M8 12l8 8 8-8', m: 's', w: 3.2 }],
    range: [
      { d: 'M11 6H6v20h5M21 6h5v20h-5', m: 's', w: 3 },
      { d: rr(12.5, 11, 7, 10, 2.4), g: 'gG' },
    ],
    fx: [
      { d: 'M14 5l2.4 6.6L23 14l-6.6 2.4L14 23l-2.4-6.6L5 14l6.6-2.4z' },
      { d: 'M24 20l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1z', g: 'gG' },
    ],
    reverb: [
      { d: 'M5 16a11 11 0 0 1 22 0', m: 's', w: 2.4, g: 'gG' },
      { d: 'M9.5 16a6.5 6.5 0 0 1 13 0', m: 's', w: 2.6 },
      { d: 'M13.5 24v-8M18.5 24v-8', m: 's', w: 2.6 },
    ],
    echo: [
      { d: rr(5, 9, 4.5, 14, 2.2) }, { d: rr(13, 11.5, 4.5, 9, 2.2), g: 'gG' }, { d: rr(21, 13.5, 4.5, 5, 2.2), g: 'gG' },
    ],
    eightd: [
      { d: 'M16 7a9 4 0 1 0 0.01 0z', m: 's', w: 2.2, g: 'gG' },
      { d: 'M16 12.5a3.5 3.5 0 1 0 0.01 0z' },
      { d: 'M25 15.5l2 2.5 2-3', m: 's', w: 2.2 },
    ],
    chip: [
      { d: 'M5 22h6v-6h6v-6h6v-4h4', m: 's', w: 3 },
      { d: rr(5, 24, 22, 2.5, 1.2), g: 'gG' },
    ],
    vinyl: [
      { d: 'M16 4a12 12 0 1 0 0.01 0z', g: 'gG' },
      { d: 'M16 9a7 7 0 1 0 0.01 0z', m: 's', w: 1.6, g: 'gK' },
      { d: 'M16 14a2 2 0 1 0 0.01 0z', g: 'gK' },
    ],
    chan: [
      { d: 'M12 8a8 8 0 1 0 0.01 0z', m: 's', w: 2.6 },
      { d: 'M20 8a8 8 0 1 0 0.01 0z', m: 's', w: 2.6, g: 'gG' },
    ],
    master: [
      { d: 'M7 25V13M13 25V7M19 25V16M25 25V10', m: 's', w: 3.2 },
      { d: 'M5 27h22', m: 's', w: 2, g: 'gG' },
    ],
    loop: [
      { d: 'M9 12h13a5 5 0 0 1 0 10H12', m: 's', w: 2.8 },
      { d: 'M12 8l-4 4 4 4', m: 's', w: 2.8, g: 'gG' },
    ],
    duck: [
      { d: 'M4 10h8l4 12h12', m: 's', w: 3 },
      { d: 'M14 8v4', m: 's', w: 2, g: 'gG' },
    ],
    ring: [
      { d: 'M8 22c2-2 2-5 2-8a6 6 0 0 1 12 0c0 3 0 6 2 8z' },
      { d: 'M14 26a2.2 2.2 0 0 0 4 0', m: 's', w: 2.4, g: 'gG' },
    ],
    bpm: [
      { d: 'M11 27L14 5h4l3 22z', m: 's', w: 2.4 },
      { d: 'M16 22L22 9', m: 's', w: 2.4, g: 'gG' },
    ],
    home: [
      { d: rr(5, 5, 9.5, 9.5, 3.2) }, { d: rr(17.5, 5, 9.5, 9.5, 3.2), g: 'gG' },
      { d: rr(5, 17.5, 9.5, 9.5, 3.2), g: 'gG' }, { d: rr(17.5, 17.5, 9.5, 9.5, 3.2) },
    ],
    wave: [
      { d: rr(4.00, 11.27, 2.65, 7.95, 1.32) },
      { d: rr(8.24, 6.65, 2.65, 18.06, 1.32) },
      { d: rr(12.48, 11.27, 2.65, 11.17, 1.32) },
      { d: rr(16.87, 8.50, 2.65, 15.37, 1.32), g: 'gG' },
      { d: rr(21.11, 4.68, 2.65, 22.68, 1.32) },
      { d: rr(25.35, 13.88, 2.65, 9.99, 1.32), g: 'gG' },
    ],
    photo: [
      { d: rr(4.5, 6, 23, 20, 5), m: 's', w: 2.4 },
      { d: 'M9 22l5-6 4 4 3-3 4 5', m: 's', w: 2.4, g: 'gG' },
      { d: 'M11 12.2a1.9 1.9 0 1 0 0.01 0z' },
    ],
    film: [
      { d: rr(4.5, 6.5, 23, 19, 4.5), m: 's', w: 2.4 },
      { d: 'M13.5 12l7 4-7 4z', g: 'gG' },
    ],
    crop: [
      { d: 'M9 3v18a2 2 0 0 0 2 2h18', m: 's', w: 2.8 },
      { d: 'M3 9h18a2 2 0 0 1 2 2v18', m: 's', w: 2.8, g: 'gG' },
    ],
    filters: [
      { d: 'M16 5a7 7 0 1 0 0.01 0z', m: 's', w: 2.4 },
      { d: 'M11 14a7 7 0 1 0 0.01 0z', m: 's', w: 2.4, g: 'gG' },
      { d: 'M21 14a7 7 0 1 0 0.01 0z', m: 's', w: 2.4, g: 'gG' },
    ],
    sun: [
      { d: 'M16 10.5a5.5 5.5 0 1 0 0.01 0z' },
      { d: 'M16 3.5v3M16 25.5v3M3.5 16h3M25.5 16h3M7.2 7.2l2.1 2.1M22.7 22.7l2.1 2.1M7.2 24.8l2.1-2.1M22.7 9.3l2.1-2.1', m: 's', w: 2.4, g: 'gG' },
    ],
    drop: [
      { d: 'M16 4.5C11 11 8 14.6 8 19a8 8 0 0 0 16 0c0-4.4-3-8-8-14.5z' },
      { d: 'M12.5 20a3.6 3.6 0 0 0 3 3.4', m: 's', w: 2, g: 'gK' },
    ],
    curve: [
      { d: 'M4.5 27.5C10 27 12 8 27.5 4.5', m: 's', w: 3 },
      { d: 'M4.5 27.5h23', m: 's', w: 1.8, g: 'gG' },
      { d: 'M14 15.6a2 2 0 1 0 0.01 0z' },
    ],
    hsl: [
      { d: 'M9 9a6 6 0 1 0 0.01 0z', m: 's', w: 2.6 },
      { d: 'M23 9a6 6 0 1 0 0.01 0z', m: 's', w: 2.6, g: 'gG' },
      { d: 'M16 19a6 6 0 1 0 0.01 0z', m: 's', w: 2.6, g: 'gG' },
    ],
    detail: [
      { d: 'M16 5L28 26H4z', m: 's', w: 2.8 },
      { d: 'M16 13l5 9h-10z', g: 'gG' },
    ],
    text: [
      { d: 'M6 7h20M16 7v19', m: 's', w: 3.4 },
      { d: 'M11.5 26h9', m: 's', w: 2.6, g: 'gG' },
    ],
    brush: [
      { d: 'M25 4.5a2.3 2.3 0 0 1 2.5 2.5L16 18.5l-3.5-3.5z' },
      { d: 'M12 17c-3 0-5 2-5 5 0 1.6-1 2.8-2.5 3.5C8 28 14 27 14 21z', g: 'gG' },
    ],
    eyeoff: [
      { d: 'M3 16s5-8 13-8 13 8 13 8-5 8-13 8S3 16 3 16z', m: 's', w: 2.6 },
      { d: 'M16 12.5a3.5 3.5 0 1 0 0.01 0z', g: 'gG' },
      { d: 'M5 5l22 22', m: 's', w: 2.8 },
    ],
    compare: [
      { d: rr(4, 7, 11, 18, 3.5), m: 's', w: 2.6 }, { d: rr(17, 7, 11, 18, 3.5), g: 'gG' },
    ],
    rotate: [
      { d: 'M8 12a9 9 0 1 1-1.5 9', m: 's', w: 2.8 },
      { d: 'M5 6v7h7', m: 's', w: 2.8, g: 'gG' },
    ],
    flip: [
      { d: 'M16 4v24', m: 's', w: 2.4, g: 'gG' },
      { d: 'M13 9L4 24h9z' }, { d: 'M19 9l9 15h-9z', g: 'gG' },
    ],
    chev: [{ d: 'M11 12l5 5 5-5', m: 's', w: 3 }],
    folder: [
      { d: 'M5 9.5a2.5 2.5 0 0 1 2.5-2.5h5l2.6 3H24.5A2.5 2.5 0 0 1 27 12.5v11a2.5 2.5 0 0 1-2.5 2.5h-17A2.5 2.5 0 0 1 5 23.5z' },
    ],
    align: [
      { d: 'M6 5v22', m: 's', w: 2.6, g: 'gG' },
      { d: rr(9.5, 8, 16, 6, 2.4) }, { d: rr(9.5, 18, 10, 6, 2.4) },
    ],
  };
  const DARK = ['play', 'pause', 'export', 'share', 'add', 'check'];

  function symbol(name, dark) {
    let def = I[name], flip = false;
    if (def.flip) { flip = true; def = I[def.flip]; }
    const body = def.map((p) => part(p, dark)).join('');
    return `<symbol id="i-${name}${dark ? '-k' : ''}" viewBox="0 0 32 32" overflow="visible">${flip ? `<g transform="translate(32 0) scale(-1 1)">${body}</g>` : body}</symbol>`;
  }

  const sprite = document.createElementNS(NS, 'svg');
  sprite.setAttribute('aria-hidden', 'true');
  sprite.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  sprite.innerHTML = defs + Object.keys(I).map((n) => symbol(n, false)).join('') + DARK.map((n) => symbol(n, true)).join('');
  document.body.prepend(sprite);

  function hydrate(root = document) {
    root.querySelectorAll('i[data-i]').forEach((el) => {
      const s = document.createElementNS(NS, 'svg');
      s.setAttribute('viewBox', '0 0 32 32');
      s.setAttribute('class', ('ic ' + (el.className || '')).trim());
      s.setAttribute('aria-hidden', 'true');
      s.innerHTML = `<use href="#i-${el.dataset.i}"/>`;
      el.replaceWith(s);
    });
  }
  window.VolnaIcons = { hydrate, set(svg, name) { svg.querySelector('use').setAttribute('href', '#i-' + name); } };
})();
