/**
 * 生成一张测试用 PNG（纯 Node，无依赖）。
 *
 * 【为什么不用现成工具】
 *   界面验收需要一张**真实**的 PNG 来验证"图片能不能加载出来"。
 *   用脚本现画一张最省事：颜色、大小都可控，而且不往仓库里塞二进制。
 *
 * 【PNG 的结构】
 *   文件 = 8 字节签名 + 若干个"块"（chunk）
 *   每个块 = 长度(4) + 类型(4) + 数据 + CRC(4)
 *   必需的块有三个：
 *     IHDR —— 宽、高、位深、颜色类型
 *     IDAT —— 压缩后的像素数据
 *     IEND —— 结束标记
 *   像素数据每行前面要加一个"过滤器字节"（这里用 0 = 不过滤）。
 *
 * 用法：node scripts/make-test-png.mjs <输出路径> [宽] [高]
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const outPath = args[0] ?? 'test.png';
const width = Number(args[1]) || 240;
const height = Number(args[2]) || 140;

/** CRC32（PNG 用的那个多项式 0xEDB88320）。 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

// ---- 画一张"渐变 + 网格"的图，肉眼一眼能看出是不是它 ----
const raw = Buffer.alloc(height * (width * 3 + 1));
let offset = 0;
for (let y = 0; y < height; y += 1) {
  raw[offset] = 0; // 过滤器：0 = None
  offset += 1;
  for (let x = 0; x < width; x += 1) {
    const grid = x % 40 === 0 || y % 40 === 0;
    raw[offset] = grid ? 40 : 30 + Math.floor((x / width) * 180);
    raw[offset + 1] = grid ? 60 : 90 + Math.floor((y / height) * 120);
    raw[offset + 2] = grid ? 90 : 200 - Math.floor((x / width) * 60);
    offset += 3;
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(width, 0);
ihdr.writeUInt32BE(height, 4);
ihdr[8] = 8; // 位深
ihdr[9] = 2; // 颜色类型：2 = 真彩 RGB
ihdr[10] = 0; // 压缩
ihdr[11] = 0; // 过滤
ihdr[12] = 0; // 隔行

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

writeFileSync(outPath, png);
console.log(`已生成 ${outPath}（${width}x${height}，${png.length} 字节）`);
