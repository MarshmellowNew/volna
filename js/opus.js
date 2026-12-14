/* Opus в контейнере Ogg через WebCodecs (если браузер умеет). */
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04C11DB7 : r << 1; t[i] = r >>> 0; } return t; })();

function page(serial, seq, flags, granule, packets) {
  const segs = [];
  for (const p of packets) { let n = p.length; while (n >= 255) { segs.push(255); n -= 255; } segs.push(n); }
  let size = 27 + segs.length; for (const p of packets) size += p.length;
  const out = new Uint8Array(size), dv = new DataView(out.buffer);
  out.set([0x4F, 0x67, 0x67, 0x53, 0, flags]);
  dv.setUint32(6, granule % 4294967296, true); dv.setUint32(10, Math.floor(granule / 4294967296), true);
  dv.setUint32(14, serial, true); dv.setUint32(18, seq, true); out[26] = segs.length;
  out.set(segs, 27);
  let o = 27 + segs.length; for (const p of packets) { out.set(p, o); o += p.length; }
  let c = 0; for (let i = 0; i < out.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ out[i]) & 255]) >>> 0;
  dv.setUint32(22, c, true);
  return out;
}

export async function opusSupported() {
  try {
    if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return false;
    const r = await AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
    return !!(r && r.supported);
  } catch (e) { return false; }
}

/* buf: AudioBuffer с частотой 48000. Возвращает Blob audio/ogg. */
export async function encodeOpus(buf, kbps, onProgress, token) {
  const sr = 48000, nCh = Math.min(2, buf.numberOfChannels), len = buf.length, FR = 960;
  if (buf.sampleRate !== sr) throw new Error('opus-sr');
  const packets = []; let preskip = 312, error = null;
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d); packets.push(d);
      const desc = meta && meta.decoderConfig && meta.decoderConfig.description;
      if (desc && packets.length === 1 && desc.byteLength >= 12) { const v = new DataView(desc.buffer || desc, desc.byteOffset || 0); preskip = v.getUint16(10, true); }
    },
    error: (e) => { error = e; },
  });
  enc.configure({ codec: 'opus', sampleRate: sr, numberOfChannels: nCh, bitrate: kbps * 1000 });
  const chs = []; for (let c = 0; c < nCh; c++) chs.push(buf.getChannelData(c));
  const total = Math.ceil(len / FR);
  for (let f = 0; f < total; f++) {
    if (token && token.cancelled) { enc.close(); return null; }
    if (error) throw error;
    const data = new Float32Array(FR * nCh);
    for (let c = 0; c < nCh; c++) { const src = chs[c], base = c * FR, s = f * FR; for (let i = 0; i < FR && s + i < len; i++) data[base + i] = src[s + i]; }
    const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: FR, numberOfChannels: nCh, timestamp: Math.round(f * FR / sr * 1e6), data });
    enc.encode(ad); ad.close();
    if (f % 100 === 0) { onProgress && onProgress(f / total); await new Promise((r) => setTimeout(r)); }
  }
  await enc.flush(); enc.close();
  if (error) throw error;
  const serial = (Math.random() * 4294967295) >>> 0, pages = [];
  const head = new Uint8Array(19), dv = new DataView(head.buffer);
  head.set([0x4F, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, nCh]); dv.setUint16(10, preskip, true); dv.setUint32(12, sr, true); dv.setUint16(16, 0, true); head[18] = 0;
  const vendor = new TextEncoder().encode('Volna'), tags = new Uint8Array(8 + 4 + vendor.length + 4), tv = new DataView(tags.buffer);
  tags.set([0x4F, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73]); tv.setUint32(8, vendor.length, true); tags.set(vendor, 12); tv.setUint32(12 + vendor.length, 0, true);
  pages.push(page(serial, 0, 2, 0, [head]), page(serial, 1, 0, 0, [tags]));
  let seq = 2; const PER = 40;
  for (let i = 0; i < packets.length; i += PER) {
    const grp = packets.slice(i, i + PER), isLast = i + PER >= packets.length;
    const gran = isLast ? preskip + len : preskip + (i + grp.length) * FR;
    pages.push(page(serial, seq++, isLast ? 4 : 0, gran, grp));
  }
  return new Blob(pages, { type: 'audio/ogg' });
}
