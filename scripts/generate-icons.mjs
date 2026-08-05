/**
 * Generates the app's placeholder launcher, adaptive and splash images.
 *
 * There is no image library in this project and no font rasteriser, so the mark is
 * built from geometry alone: an "¡ !" pair — a dot over a bar, and its mirror. Signed
 * distance fields give clean antialiased edges at any size, and PNG is written directly
 * with node's zlib, so this runs with no dependencies at all.
 *
 * Run: node scripts/generate-icons.mjs
 * Replace assets/*.png with real artwork whenever it exists; nothing else needs editing.
 */
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');

const ACCENT = [0x7c, 0x6c, 0xfc];
const LIGHT  = [0xee, 0xee, 0xf5];

// ─── PNG encoding ─────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Encodes RGBA bytes as a PNG buffer. */
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // colour type: RGBA
  // 10..12 stay zero: deflate, adaptive filtering, no interlace

  // One filter byte (0 = none) per scanline, then the row's pixels.
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ─── Signed distance fields ───────────────────────────────────────────────────

const sdCircle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r;

function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}

/**
 * The "¡ !" pair, centred on (cx, cy) and h tall.
 *
 * The left glyph carries its dot on top and bar below; the right glyph mirrors it. Both
 * are drawn from the same measurements so the pair stays optically balanced at any size.
 */
function markShapes(cx, cy, h) {
  const barW = h * 0.185;
  const dotR = barW * 0.60;
  const gap  = h * 0.095;
  const barH = h - 2 * dotR - gap;
  const spread = h * 0.26;

  const top = cy - h / 2;
  const bot = cy + h / 2;
  const lx  = cx - spread;
  const rx  = cx + spread;

  return [
    (x, y) => sdCircle(x, y, lx, top + dotR, dotR),
    (x, y) => sdRoundRect(x, y, lx, top + 2 * dotR + gap + barH / 2, barW / 2, barH / 2, barW / 2),
    (x, y) => sdRoundRect(x, y, rx, top + barH / 2, barW / 2, barH / 2, barW / 2),
    (x, y) => sdCircle(x, y, rx, bot - dotR, dotR),
  ];
}

/** 1px-wide antialiased coverage from a distance value. */
const coverage = d => Math.max(0, Math.min(1, 0.5 - d));

/**
 * Renders one image.
 *
 * `background` null leaves the canvas transparent — required for the Android adaptive
 * foreground, which is composited over its own colour layer, and for the splash, which
 * sits on the configured splash colour.
 */
function render({ size, background, markColour, markHeight }) {
  const rgba = Buffer.alloc(size * size * 4);
  const shapes = markShapes(size / 2, size / 2, markHeight);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5, py = y + 0.5;

      let d = Infinity;
      for (const s of shapes) d = Math.min(d, s(px, py));
      const a = coverage(d);

      const i = (y * size + x) * 4;
      if (background) {
        rgba[i]     = Math.round(background[0] * (1 - a) + markColour[0] * a);
        rgba[i + 1] = Math.round(background[1] * (1 - a) + markColour[1] * a);
        rgba[i + 2] = Math.round(background[2] * (1 - a) + markColour[2] * a);
        rgba[i + 3] = 255;
      } else {
        rgba[i]     = markColour[0];
        rgba[i + 1] = markColour[1];
        rgba[i + 2] = markColour[2];
        rgba[i + 3] = Math.round(a * 255);
      }
    }
  }
  return encodePng(size, size, rgba);
}

// ─── Output ───────────────────────────────────────────────────────────────────

fs.mkdirSync(OUT, { recursive: true });

const files = {
  // Full-bleed and fully opaque: iOS masks its own corners and renders any
  // transparency as black.
  'icon.png': render({ size: 1024, background: ACCENT, markColour: LIGHT, markHeight: 560 }),

  // Adaptive foreground. The launcher may crop to a circle, so the mark stays well
  // inside the centre safe zone and the layer itself is transparent.
  'adaptive-icon.png': render({ size: 1024, background: null, markColour: LIGHT, markHeight: 440 }),

  // Splash sits on the configured dark background, so the mark is drawn in the accent.
  'splash.png': render({ size: 1024, background: null, markColour: ACCENT, markHeight: 400 }),
};

for (const [name, buf] of Object.entries(files)) {
  fs.writeFileSync(path.join(OUT, name), buf);
  console.log(`${name.padEnd(20)} ${String(buf.length).padStart(7)} bytes`);
}
console.log(`\nWrote ${Object.keys(files).length} files to ${OUT}`);
