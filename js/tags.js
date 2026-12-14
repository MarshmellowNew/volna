/* Теги файлов: ID3v2.3 для MP3 (название, исполнитель, альбом, обложка) и LIST/INFO для WAV. */
const enc = new TextEncoder();

function u32be(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
function utf16(s) { const out = [0xff, 0xfe]; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out.push(c & 255, c >> 8); } return out; }
function frame(id, data) { return [...enc.encode(id), ...u32be(data.length), 0, 0, ...data]; }
const textFrame = (id, s) => frame(id, [1, ...utf16(s)]);

/** meta: {title, artist, album, year}; cover: Uint8Array JPEG или null. Возвращает Uint8Array тега (пустой, если нечего писать). */
export function id3v23(meta, cover) {
  const fr = [];
  if (meta.title) fr.push(...textFrame('TIT2', meta.title));
  if (meta.artist) fr.push(...textFrame('TPE1', meta.artist));
  if (meta.album) fr.push(...textFrame('TALB', meta.album));
  if (meta.year) fr.push(...textFrame('TYER', String(meta.year)));
  if (cover && cover.length) fr.push(...frame('APIC', [0, ...enc.encode('image/jpeg'), 0, 3, 0, ...cover]));
  if (!fr.length) return new Uint8Array(0);
  const n = fr.length, ss = [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
  return Uint8Array.from([0x49, 0x44, 0x33, 3, 0, 0, ...ss, ...fr]);
}

/** Добавляет LIST/INFO в конец WAV и поправляет размер RIFF. buf: ArrayBuffer. */
export function wavInfo(buf, meta) {
  const items = [['INAM', meta.title], ['IART', meta.artist], ['IPRD', meta.album], ['ICRD', meta.year && String(meta.year)]].filter((x) => x[1]);
  if (!items.length) return buf;
  const parts = [];
  for (const [id, s] of items) {
    const b = [...enc.encode(s), 0]; if (b.length % 2) b.push(0);
    parts.push(...enc.encode(id), b.length & 255, (b.length >> 8) & 255, (b.length >> 16) & 255, 0, ...b);
  }
  const listLen = 4 + parts.length, chunk = Uint8Array.from([...enc.encode('LIST'), listLen & 255, (listLen >> 8) & 255, (listLen >> 16) & 255, 0, ...enc.encode('INFO'), ...parts]);
  const out = new Uint8Array(buf.byteLength + chunk.length); out.set(new Uint8Array(buf), 0); out.set(chunk, buf.byteLength);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out.buffer;
}

/** Файл-картинка → JPEG (≤ 700 px) в Uint8Array. */
export async function coverFromFile(file) {
  const bmp = await createImageBitmap(file), k = Math.min(1, 700 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  return new Uint8Array(await blob.arrayBuffer());
}
export const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
