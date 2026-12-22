import { SR, clamp } from './speech.mjs'

// A few milliseconds of context and a raised-cosine fade avoid hard cuts.
// Gain is matched for comparisons only. Exports keep the original levels.
export function excerpt(audio, [start, end]) {
  const pad = Math.round(SR * 0.035)
  const clip = audio.slice(Math.max(start - pad, 0), Math.min(end + pad, audio.length))
  const fade = Math.min(Math.round(SR * 0.014), Math.floor(clip.length / 2))
  for (let i = 0; i < fade; i++) {
    const gain = (1 - Math.cos(Math.PI * i / fade)) / 2
    clip[i] *= gain
    clip[clip.length - i - 1] *= gain
  }
  let peak = 0, power = 0
  for (const v of clip) {
    peak = Math.max(peak, Math.abs(v))
    power += v * v
  }
  const gain = Math.min(0.92 / Math.max(0.001, peak),
    clamp(0.078 / Math.sqrt(power / Math.max(1, clip.length)), 0.25, 3))
  return clip.map(v => v * gain)
}

export function sequence(clips, region, keys = ['en', '3', '4']) {
  const parts = keys.map(k => excerpt(clips[k], k === 'en' ? region.input : region.output))
  const gap = Math.round(SR * 0.32)
  const output = new Float32Array(parts.reduce((n, a) => n + a.length, (parts.length - 1) * gap))
  let cursor = 0
  const times = parts.map((part) => {
    const start = cursor / SR
    output.set(part, cursor)
    cursor += part.length + gap
    return start
  })
  return { output, times }
}
