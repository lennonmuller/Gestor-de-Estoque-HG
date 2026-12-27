#!/usr/bin/env node
/**
 * Generates an original, crisp geometric app icon (PNG 256x256 + Windows ICO)
 * using only Node.js built-ins (zlib). No trademarked corporate logos used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const SIZE = 256;

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0; // filter none
    rgba.copy(raw, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function wrapPngAsIco(pngBuf, size) {
  // Modern Windows Vista/10/11 ICO header embedding a single 256x256 PNG frame
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(1, 4); // 1 image
  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry[2] = 0; // palette
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(6 + 16, 12); // image offset
  return Buffer.concat([header, entry, pngBuf]);
}

function drawIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const setPx = (x, y, r, g, b, a = 255) => {
    const idx = (y * size + x) * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = a;
  };

  const rr = 52;
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded square mask
      const dx = Math.max(0, Math.abs(x + 0.5 - cx) - (size / 2 - rr));
      const dy = Math.max(0, Math.abs(y + 0.5 - cy) - (size / 2 - rr));
      const dist = Math.hypot(dx, dy);
      if (dist > rr) {
        setPx(x, y, 0, 0, 0, 0);
        continue;
      }
      // Subtle forest green vertical gradient (#255E48 -> #163B2D)
      const t = y / (size - 1);
      let r = Math.round(37 + (22 - 37) * t);
      let g = Math.round(94 + (59 - 94) * t);
      let b = Math.round(72 + (45 - 72) * t);

      // Soft warm cream border inside
      if (dist > rr - 3) {
        r = 199;
        g = 220;
        b = 209;
      }

      // Minimalist juice bottle silhouette in warm off-white (#F6F5F0)
      const nx = x + 0.5 - cx;
      const ny = y + 0.5 - cy;
      const inCap = Math.abs(nx) <= 22 && ny >= -78 && ny <= -58;
      const inNeck = Math.abs(nx) <= 17 && ny >= -58 && ny <= -40;
      const inShoulder =
        ny > -40 && ny <= -12 && Math.abs(nx) <= 17 + ((ny + 40) / 28) * 32;
      const inBody = Math.abs(nx) <= 49 && ny > -12 && ny <= 78;
      const bodyCorner =
        ny > 64 && Math.abs(nx) > 35 && Math.hypot(Math.abs(nx) - 35, ny - 64) > 14;

      if (inCap || inNeck || inShoulder || (inBody && !bodyCorner)) {
        // Inner fresh liquid fill (#4E8C6F)
        const inLiquid =
          Math.abs(nx) <= 37 &&
          ny >= 10 &&
          ny <= 66 &&
          !(ny > 56 && Math.abs(nx) > 27 && Math.hypot(Math.abs(nx) - 27, ny - 56) > 10);
        if (inLiquid) {
          const lt = (ny - 10) / 56;
          r = Math.round(98 + (30 - 98) * lt);
          g = Math.round(168 + (120 - 168) * lt);
          b = Math.round(126 + (82 - 126) * lt);
        } else if (inCap) {
          r = 234;
          g = 242;
          b = 238;
        } else {
          r = 246;
          g = 245;
          b = 240;
        }
      }

      // Small leaf accent top-right of bottle
      const lx = nx - 34;
      const ly = ny + 48;
      if (Math.hypot(lx * 0.9 + ly * 0.45, -lx * 0.45 + ly * 1.15) < 15) {
        r = 134;
        g = 205;
        b = 152;
      }

      setPx(x, y, r, g, b, 255);
    }
  }
  return buf;
}

const outDir = resolve(process.cwd(), 'build');
mkdirSync(outDir, { recursive: true });
const png = encodePng(SIZE, SIZE, drawIcon(SIZE));
const ico = wrapPngAsIco(png, SIZE);
writeFileSync(join(outDir, 'icon.png'), png);
writeFileSync(join(outDir, 'icon.ico'), ico);
console.log(`Generated build/icon.png (${png.length} bytes) and build/icon.ico (${ico.length} bytes)`);
