// 生成通知提示音（resources/sounds/*.wav）
// 玻璃风铃质感的加法合成：非谐波分音 + 指数衰减 + 软起音，与液态玻璃主题呼应
// 纯 Node 合成，避免引入音频依赖；44100Hz 16bit 单声道
const fs = require('node:fs')
const path = require('node:path')

const SR = 44100

/** 分音表：频率比 / 幅度比 / 衰减倍率（越高衰减越快）——玻璃风铃的非谐波分音 */
const GLASS_PARTIALS = [
  { ratio: 1.0, amp: 1.0, decay: 1.0 },
  { ratio: 2.4, amp: 0.42, decay: 1.7 },
  { ratio: 3.9, amp: 0.22, decay: 2.4 },
  { ratio: 5.33, amp: 0.1, decay: 3.2 }
]

/**
 * 合成一个音符并叠加到缓冲
 * @param buf Float64Array 采样缓冲
 * @param baseFreq 基频
 * @param startMs 起始时间
 * @param durMs 时长
 * @param amp 总幅度
 * @param partials 分音表
 */
function addNote(buf, baseFreq, startMs, durMs, amp, partials = GLASS_PARTIALS) {
  const start = Math.floor((startMs / 1000) * SR)
  const len = Math.floor((durMs / 1000) * SR)
  const attackLen = Math.floor(0.005 * SR) // 5ms 软起音防爆音
  for (const p of partials) {
    const f = baseFreq * p.ratio
    const omega = (2 * Math.PI * f) / SR
    const decayRate = (p.decay * 6.5) / durMs // 指数衰减系数（ms 尺度）
    for (let i = 0; i < len; i++) {
      const idx = start + i
      if (idx >= buf.length) break
      const tMs = i / SR * 1000
      const env = Math.exp(-decayRate * tMs / p.decay * p.decay) // 高分音衰减更快
      const attack = i < attackLen ? i / attackLen : 1
      // 轻微相位抖动增加"玻璃感"
      const shimmer = 1 + 0.0006 * Math.sin(omega * i * 0.37)
      buf[idx] += amp * p.amp * env * attack * Math.sin(omega * i * shimmer)
    }
  }
}

function renderWav(notes, totalMs, gain = 0.8) {
  const total = Math.ceil((totalMs / 1000) * SR)
  const buf = new Float64Array(total)
  for (const n of notes) {
    addNote(buf, n.freq, n.start, n.dur, n.amp ?? 1, n.partials)
  }
  // 归一化 + 峰值限制
  let peak = 0
  for (const v of buf) peak = Math.max(peak, Math.abs(v))
  const norm = peak > 0 ? gain / peak : 0
  const pcm = Buffer.alloc(total * 2)
  for (let i = 0; i < total; i++) {
    const s = Math.max(-1, Math.min(1, buf[i] * norm))
    pcm.writeInt16LE(Math.round(s * 32767), i * 2)
  }
  // WAV 头（RIFF / PCM 16bit mono）
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(SR, 24)
  header.writeUInt32LE(SR * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

const NOTE = { C5: 523.25, G5: 784, A5: 880, B5: 987.77, C6: 1046.5, D6: 1174.66, E6: 1318.51, G6: 1568, A6: 1760 }

const SOUNDS = {
  // 默认：中性双音上行风铃
  default: { notes: [
    { freq: NOTE.E6, start: 0, dur: 420 },
    { freq: NOTE.B5, start: 130, dur: 420, amp: 0.8 }
  ], total: 620 },
  // 微信：温暖双音上行（G5→C6）
  wechat: { notes: [
    { freq: NOTE.G5, start: 0, dur: 380 },
    { freq: NOTE.C6, start: 150, dur: 430, amp: 0.9 }
  ], total: 640 },
  // QQ：明亮快弹双音（C6→G6）
  qq: { notes: [
    { freq: NOTE.C6, start: 0, dur: 260 },
    { freq: NOTE.G6, start: 90, dur: 300, amp: 0.75 }
  ], total: 460 },
  // 企业微信：柔和单音 + 泛音长尾
  wework: { notes: [
    { freq: NOTE.A5, start: 0, dur: 520 }
  ], total: 640 },
  // 钉钉：清脆高双音（D6→A6）
  dingtalk: { notes: [
    { freq: NOTE.D6, start: 0, dur: 300 },
    { freq: NOTE.A6, start: 110, dur: 320, amp: 0.65 }
  ], total: 500 }
}

const outDir = path.join(__dirname, '..', 'resources', 'sounds', 'glass')
fs.mkdirSync(outDir, { recursive: true })
for (const [name, spec] of Object.entries(SOUNDS)) {
  const wav = renderWav(spec.notes, spec.total)
  const file = path.join(outDir, `${name}.wav`)
  fs.writeFileSync(file, wav)
  console.log(`${name}.wav  ${(wav.length / 1024).toFixed(1)} KB`)
}
console.log('sounds written to', outDir)
