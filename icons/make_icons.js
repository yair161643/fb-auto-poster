const { createCanvas } = (() => {
  try { return require('canvas'); } catch { return null; }
})() || {};

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const dir = __dirname;

function makePng(size) {
  // RGBA row data
  const cx = size / 2, cy = size / 2;
  const cr = size * 0.22; // corner radius

  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = new Uint8Array(size * 4);
    for (let x = 0; x < size; x++) {
      const dx = Math.max(Math.abs(x - cx) - (size / 2 - cr), 0);
      const dy = Math.max(Math.abs(y - cy) - (size / 2 - cr), 0);
      const inRect = Math.sqrt(dx * dx + dy * dy) <= cr;

      if (inRect) {
        row[x * 4] = 24;
        row[x * 4 + 1] = 119;
        row[x * 4 + 2] = 242;
        row[x * 4 + 3] = 255;
      }
    }
    rows.push(row);
  }

  // Draw white "f"
  const stemX = Math.round(size * 0.54);
  const stroke = Math.max(1, Math.round(size / 11));
  const topY = Math.round(size * 0.16);
  const botY = Math.round(size * 0.84);
  const crossY = Math.round(size * 0.48);
  const crossEnd = Math.round(size * 0.74);
  const arcEndX = Math.round(size * 0.76);
  const arcBotY = Math.round(size * 0.36);

  const setWhite = (x, y) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    if (rows[y][x * 4 + 3] === 255) {
      rows[y][x * 4] = 255;
      rows[y][x * 4 + 1] = 255;
      rows[y][x * 4 + 2] = 255;
      rows[y][x * 4 + 3] = 255;
    }
  };

  // Vertical stem
  for (let y = topY; y <= botY; y++)
    for (let s = -stroke; s <= stroke; s++)
      setWhite(stemX + s, y);

  // Top arc / serif
  for (let x = stemX; x <= arcEndX; x++)
    for (let s = -stroke; s <= stroke; s++) {
      setWhite(x, topY + s);
      setWhite(x, arcBotY + s);
    }
  for (let y = topY; y <= arcBotY; y++)
    for (let s = -stroke; s <= stroke; s++)
      setWhite(arcEndX + s, y);

  // Crossbar
  for (let x = stemX - stroke; x <= crossEnd; x++)
    for (let s = -stroke; s <= stroke; s++)
      setWhite(x, crossY + s);

  // Build raw PNG data
  let rawData = Buffer.alloc(0);
  for (const row of rows) {
    rawData = Buffer.concat([rawData, Buffer.from([0]), Buffer.from(row)]);
  }

  const compressed = zlib.deflateSync(rawData);

  function crc32(buf) {
    let crc = 0xffffffff;
    for (const byte of buf) {
      crc ^= byte;
      for (let j = 0; j < 8; j++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function chunk(name, data) {
    const nameBuf = Buffer.from(name);
    const lenBuf = Buffer.allocUnsafe(4);
    lenBuf.writeUInt32BE(data.length);
    const crcBuf = Buffer.allocUnsafe(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([nameBuf, data])));
    return Buffer.concat([lenBuf, nameBuf, data, crcBuf]);
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 2;  // color type RGB... wait, we need RGBA = 6
  ihdr[9] = 6;
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  // Re-encode as RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

[16, 32, 48, 128].forEach(size => {
  const png = makePng(size);
  const outPath = path.join(dir, `icon${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`Created icon${size}.png (${size}x${size}, ${png.length} bytes)`);
});
console.log('Done!');
