import test from 'node:test';
import assert from 'node:assert/strict';
import { id3v23, wavInfo } from '../js/tags.js';

test('id3v23: заголовок, размер и кадры', () => {
  const t = id3v23({ title: 'Тили', artist: 'Я' }, new Uint8Array([1, 2, 3]));
  assert.equal(String.fromCharCode(...t.slice(0, 3)), 'ID3');
  assert.equal(t[3], 3);
  const size = (t[6] << 21) | (t[7] << 14) | (t[8] << 7) | t[9];
  assert.equal(size, t.length - 10);
  const s = String.fromCharCode(...t);
  for (const id of ['TIT2', 'TPE1', 'APIC']) assert.ok(s.includes(id));
  assert.ok(!s.includes('TALB'));
});
test('id3v23: пустые теги — пустой результат', () => { assert.equal(id3v23({}, null).length, 0); });
test('wavInfo: размер RIFF и LIST', () => {
  const wav = new Uint8Array(44 + 8); wav.set([0x52, 0x49, 0x46, 0x46], 0); new DataView(wav.buffer).setUint32(4, wav.length - 8, true); wav.set([0x57, 0x41, 0x56, 0x45], 8);
  const out = new Uint8Array(wavInfo(wav.buffer, { title: 'Песня', artist: 'Автор' }));
  assert.ok(out.length > wav.length);
  assert.equal(new DataView(out.buffer).getUint32(4, true), out.length - 8);
  const s = String.fromCharCode(...out.slice(wav.length, wav.length + 12));
  assert.ok(s.startsWith('LIST'));
  assert.ok(s.endsWith('INFO'));
  assert.equal(wavInfo(wav.buffer, {}).byteLength, wav.length);
});
