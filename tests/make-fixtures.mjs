/*
 * make-fixtures.mjs — generate small binary test assets with no dependencies:
 *   <dir>/narration.wav  ~4s quiet mono tone (decodable audio for reveal tests)
 *   <dir>/slide.png      64x64 PNG
 *   <dir>/narration.vtt  3 cues
 * Usage: node tests/make-fixtures.mjs <dir>
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: make-fixtures.mjs <dir>'); process.exit(1); }
mkdirSync(dir, { recursive: true });

// ---- WAV: 4 seconds, 8000 Hz, mono, very quiet 220Hz tone -------------------
function makeWav(seconds, rate) {
  const n = seconds * rate;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 800); // quiet
    data.writeInt16LE(v, i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);        // PCM
  header.writeUInt16LE(1, 22);        // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
writeFileSync(join(dir, 'narration.wav'), makeWav(4, 8000));

// ---- PNG: 64x64 solid teal --------------------------------------------------
function makePng(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  let o = 0;
  for (let y = 0; y < h; y++) {
    raw[o++] = 0; // filter none
    for (let x = 0; x < w; x++) { raw[o++] = rgb[0]; raw[o++] = rgb[1]; raw[o++] = rgb[2]; }
  }
  const comp = deflateSync(raw);
  function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0, 0);
    return Buffer.concat([len, body, crc]);
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit, RGB
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', comp), chunk('IEND', Buffer.alloc(0))]);
}
function crc32(buf) {
  let c, table = crc32._t;
  if (!table) {
    table = crc32._t = [];
    for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) { c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; } table[n] = c >>> 0; }
  }
  c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) { c = table[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); }
  return (c ^ 0xFFFFFFFF) >>> 0;
}
writeFileSync(join(dir, 'slide.png'), makePng(64, 64, [40, 160, 160]));

// ---- VTT: three cues --------------------------------------------------------
const vtt = `WEBVTT

00:00:00.400 --> 00:00:01.400
The first sentence appears right away.

00:00:01.400 --> 00:00:02.600
Then the second one fades in.

00:00:02.600 --> 00:00:04.000
Finally the third completes the page.
`;
writeFileSync(join(dir, 'narration.vtt'), vtt);

console.log('fixtures written to', dir);
