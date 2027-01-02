// The QR code of a link as a PNG, for emails. The code itself is made by frontend/js/qr.js, the same as on the shop page, so a shop never gets two different ones.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const TN = {};
new Function('TN', fs.readFileSync(path.join(__dirname, '../../frontend/js/qr.js'), 'utf8'))(TN); // our own file; it only adds functions to TN

const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
  return out;
}
// 4 white squares around the code, as a scanner needs. Each square is 20 pixels, so it also prints well.
module.exports = function qrPng(text, scale = 20) {
  const m = TN.qr(text); const side = (m.length + 8) * scale;
  const white = Buffer.alloc(side + 1, 255); white[0] = 0;
  const rows = [];
  for (let y = 0; y < m.length + 8; y++) {
    const line = Buffer.from(white);
    (m[y - 4] || []).forEach((on, x) => { if (on) line.fill(0, 1 + (x + 4) * scale, 1 + (x + 5) * scale); });
    for (let i = 0; i < scale; i++) rows.push(line);
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(side, 0); head.writeUInt32BE(side, 4); head[8] = 8; // 8 bits, grey
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
};
