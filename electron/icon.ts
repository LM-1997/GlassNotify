import zlib from 'node:zlib'
import path from 'node:path'
import { app, nativeImage } from 'electron'

// PNG 编码所需的最小实现：CRC32 + chunk 打包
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

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])))
  return Buffer.concat([len, typeBuf, data, crc])
}

function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  // 每行前加 filter byte 0
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/**
 * 生成托盘图标：蓝色圆角方块 + 白色铃铛。
 * 纯数学光栅化，避免引入图像依赖。
 */
export function createTrayIcon(): Electron.NativeImage {
  // 优先加载 Blender 渲染的琉璃图标；缺失时回退程序化绘制
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(app.getAppPath(), 'resources', 'icon.png')
  try {
    const img = nativeImage.createFromPath(iconPath)
    if (!img.isEmpty()) {
      return img.resize({ width: 32, height: 32 })
    }
  } catch {
    // 回退程序化
  }
  return proceduralTrayIcon()
}

function proceduralTrayIcon(): Electron.NativeImage {
  const S = 32
  const rgba = Buffer.alloc(S * S * 4)
  const radius = 7
  const bg: [number, number, number] = [59, 130, 246] // #3B82F6

  const inRoundedRect = (x: number, y: number): boolean => {
    const fx = Math.min(Math.max(x, 0), S - 1) - (S - 1) / 2
    const fy = Math.min(Math.max(y, 0), S - 1) - (S - 1) / 2
    const half = (S - 1) / 2
    const dx = Math.max(Math.abs(fx) - (half - radius), 0)
    const dy = Math.max(Math.abs(fy) - (half - radius), 0)
    return dx * dx + dy * dy <= radius * radius
  }

  // 铃铛：顶部圆 + 张开的梯形身 + 底部小锤
  const inBell = (x: number, y: number): boolean => {
    const cx = (S - 1) / 2
    const dx = x - cx
    // 顶球
    if (dx * dx + (y - 10) * (y - 10) <= 5 * 5) return true
    // 钟身：y 从 10 到 22，半宽从 5 线性张开到 11
    if (y >= 10 && y <= 22) {
      const half = 5 + ((y - 10) / 12) * 6
      if (Math.abs(dx) <= half) return true
    }
    // 底沿横条
    if (y >= 22 && y <= 24 && Math.abs(dx) <= 11.5) return true
    // 小锤
    if (dx * dx + (y - 27) * (y - 27) <= 2.2 * 2.2) return true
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
  return nativeImage.createFromBuffer(encodePng(S, S, rgba), { width: S, height: S })
}
