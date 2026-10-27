// 生成应用图标 resources/icon.png（256x256，蓝底白铃铛）
// 纯 Node 实现 PNG 编码，避免引入图像依赖；与 electron/icon.ts 同一绘制逻辑
const zlib = require('node:zlib')
const fs = require('node:fs')
const path = require('node:path')

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])))
  return Buffer.concat([len, typeBuf, data, crc])
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const S = 256
const rgba = Buffer.alloc(S * S * 4)
const radius = 56
const bg = [59, 130, 246]

const inRoundedRect = (x, y) => {
  const half = (S - 1) / 2
  const dx = Math.max(Math.abs(x - half) - (half - radius), 0)
  const dy = Math.max(Math.abs(y - half) - (half - radius), 0)
  return dx * dx + dy * dy <= radius * radius
}

// 铃铛：顶球 + 张开的钟身 + 底沿 + 小锤（按 256 尺度等比放大）
const inBell = (x, y) => {
  const cx = (S - 1) / 2
  const dx = x - cx
  if (dx * dx + (y - 80) * (y - 80) <= 40 * 40) return true
  if (y >= 80 && y <= 176) {
    const half = 40 + ((y - 80) / 96) * 48
    if (Math.abs(dx) <= half) return true
  }
  if (y >= 176 && y <= 192 && Math.abs(dx) <= 92) return true
  if (dx * dx + (y - 216) * (y - 216) <= 18 * 18) return true
  return false
}

for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4
    if (inRoundedRect(x, y)) {
      const white = inBell(x, y)
      rgba[i] = white ? 255 : bg[0]
      rgba[i + 1] = white ? 255 : bg[1]
      rgba[i + 2] = white ? 255 : bg[2]
      rgba[i + 3] = 255
    }
  }
}

const out = path.join(__dirname, '..', 'resources', 'icon.png')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, encodePng(S, S, rgba))
console.log('icon written:', out, `${S}x${S}`)
