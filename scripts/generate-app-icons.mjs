#!/usr/bin/env node
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const sourceArtPath = path.join(
  root,
  'src',
  'assets',
  'images',
  'printstudio_app_icon_1796654365405.jpg'
);
const buildDir = path.join(root, 'build');
const publicDir = path.join(root, 'public');

/**
 * Renders a rounded squircle icon with transparent outside corners onto a square canvas.
 */
async function renderIconCanvas(targetSize, sourceImage) {
  const canvas = createCanvas(targetSize, targetSize);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, targetSize, targetSize);

  // Subtle ~4.5% padding so the squircle matches Windows 11 desktop & Start Menu proportions
  const pad = targetSize * 0.045;
  const drawSize = targetSize - pad * 2;
  const cx = targetSize / 2;
  const cy = targetSize / 2;
  const half = drawSize / 2;

  // Build smooth superellipse (squircle) clip path: |x/half|^p + |y/half|^p = 1
  const p = 4.6;
  const steps = 180;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const px = cx + Math.sign(cosT) * half * Math.pow(Math.abs(cosT), 2 / p);
    const py = cy + Math.sign(sinT) * half * Math.pow(Math.abs(sinT), 2 / p);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.clip();

  if (sourceImage) {
    // Tightly crop inside the 656x656 squircle located at (184, 184) with a 4px inset so zero dark backdrop edges appear
    const cropOffset = 188;
    const cropSize = 648;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      sourceImage,
      cropOffset,
      cropOffset,
      cropSize,
      cropSize,
      pad,
      pad,
      drawSize,
      drawSize
    );
  } else {
    // Clean deterministic vector fallback matching the PrintStudio Pro palette
    const grad = ctx.createLinearGradient(pad, pad, pad + drawSize, pad + drawSize);
    grad.addColorStop(0, '#0ea5e9');
    grad.addColorStop(1, '#2563eb');
    ctx.fillStyle = grad;
    ctx.fillRect(pad, pad, drawSize, drawSize);

    ctx.fillStyle = '#ffffff';
    const bodyX = cx - drawSize * 0.28;
    const bodyY = cy - drawSize * 0.08;
    const bodyW = drawSize * 0.56;
    const bodyH = drawSize * 0.28;
    ctx.beginPath();
    ctx.roundRect(bodyX, bodyY, bodyW, bodyH, drawSize * 0.06);
    ctx.fill();
    ctx.fillRect(cx - drawSize * 0.17, cy - drawSize * 0.28, drawSize * 0.34, drawSize * 0.22);
    ctx.fillRect(cx - drawSize * 0.17, cy + drawSize * 0.12, drawSize * 0.34, drawSize * 0.18);
  }
  ctx.restore();
  return canvas;
}

/**
 * Encodes a 32-bit BGRA BMP DIB + 1bpp AND mask entry for classic Windows ICO compatibility.
 */
function encodeIcoBmpFrame(canvas, size) {
  const ctx = canvas.getContext('2d');
  const rgba = ctx.getImageData(0, 0, size, size).data;
  const headerSize = 40;
  const pixelBytesSize = size * size * 4;
  const andRowStride = Math.ceil(size / 32) * 4;
  const andMaskSize = andRowStride * size;
  const buf = Buffer.alloc(headerSize + pixelBytesSize + andMaskSize);

  buf.writeUInt32LE(40, 0);
  buf.writeInt32LE(size, 4);
  buf.writeInt32LE(size * 2, 8);
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(32, 14);
  buf.writeUInt32LE(0, 16);
  buf.writeUInt32LE(pixelBytesSize + andMaskSize, 20);

  // Bottom-up BGRA pixels
  let pixOffset = headerSize;
  for (let y = size - 1; y >= 0; y--) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      buf[pixOffset++] = rgba[i + 2]; // B
      buf[pixOffset++] = rgba[i + 1]; // G
      buf[pixOffset++] = rgba[i];     // R
      buf[pixOffset++] = rgba[i + 3]; // A
    }
  }

  // Bottom-up 1bpp AND transparency mask (1 = transparent)
  const andBase = headerSize + pixelBytesSize;
  for (let y = size - 1; y >= 0; y--) {
    const destRow = (size - 1 - y) * andRowStride;
    for (let x = 0; x < size; x++) {
      const alpha = rgba[(y * size + x) * 4 + 3];
      if (alpha < 128) {
        const byteIdx = andBase + destRow + Math.floor(x / 8);
        buf[byteIdx] |= 1 << (7 - (x % 8));
      }
    }
  }
  return buf;
}

/**
 * Packs multi-resolution frames [16, 24, 32, 48, 64, 128, 256] into a valid Windows .ico buffer.
 */
function buildIcoBuffer(entries) {
  const dirHeaderSize = 6;
  const dirEntrySize = 16;
  const count = entries.length;
  let offset = dirHeaderSize + dirEntrySize * count;
  const totalSize = offset + entries.reduce((sum, e) => sum + e.data.length, 0);
  const out = Buffer.alloc(totalSize);

  out.writeUInt16LE(0, 0); // Reserved
  out.writeUInt16LE(1, 2); // Type 1 = ICON
  out.writeUInt16LE(count, 4);

  let dirCursor = dirHeaderSize;
  for (const entry of entries) {
    out.writeUInt8(entry.size >= 256 ? 0 : entry.size, dirCursor);
    out.writeUInt8(entry.size >= 256 ? 0 : entry.size, dirCursor + 1);
    out.writeUInt8(0, dirCursor + 2);
    out.writeUInt8(0, dirCursor + 3);
    out.writeUInt16LE(1, dirCursor + 4);
    out.writeUInt16LE(32, dirCursor + 6);
    out.writeUInt32LE(entry.data.length, dirCursor + 8);
    out.writeUInt32LE(offset, dirCursor + 12);
    entry.data.copy(out, offset);
    offset += entry.data.length;
    dirCursor += dirEntrySize;
  }
  return out;
}

async function main() {
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(publicDir, { recursive: true });

  const sourceImage = existsSync(sourceArtPath)
    ? await loadImage(sourceArtPath).catch(() => null)
    : null;

  const master512 = await renderIconCanvas(512, sourceImage);
  const icon256 = await renderIconCanvas(256, sourceImage);

  writeFileSync(path.join(buildDir, 'icon.png'), master512.toBuffer('image/png'));
  writeFileSync(path.join(publicDir, 'icon.png'), icon256.toBuffer('image/png'));

  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const frames = [];
  for (const size of icoSizes) {
    const c = size === 256 ? icon256 : await renderIconCanvas(size, sourceImage);
    const data = size === 256 ? c.toBuffer('image/png') : encodeIcoBmpFrame(c, size);
    frames.push({ size, data });
  }
  const icoBuffer = buildIcoBuffer(frames);
  writeFileSync(path.join(buildDir, 'icon.ico'), icoBuffer);

  console.log(
    `[icons] Generated build/icon.png (512x512), build/icon.ico (${icoSizes.join(',')}px, ${icoBuffer.length} bytes), and public/icon.png (256x256).`
  );
}

main().catch((err) => {
  console.error('[icons] Failed to generate icons:', err);
  process.exit(1);
});
