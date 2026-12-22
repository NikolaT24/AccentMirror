// Follow relative pitch movement without resampling the words. All coordinates
// outside the pitch tracker are in samples at the studio's native rate.
import { SR, clamp } from './speech.mjs'

const step = 180
const decimation = 3
const rate = SR / decimation
const shortest = Math.floor(rate / 400)
const longest = Math.ceil(rate / 70)
const middle = a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]
const semitones = hz => 12 * Math.log2(hz)
const ratio = st => 2 ** (st / 12)
const mix = (a, b, t) => a + t * (b - a)

// YIN-style cumulative mean normalized difference. Compare two signal windows
// symmetric about the analysis point. A weak periodic fit is left unvoiced.
function period(x, at, diff) {
  const size = 160
  let sum = 0, best = shortest
  for (let d = 1; d <= longest + 1; d++) {
    const start = at - Math.floor((size + d) / 2)
    let e = 0
    for (let j = start; j < start + size; j++) e += (x[j] - x[j + d]) ** 2
    sum += e
    diff[d] = sum > 1e-10 ? d * e / sum : 1
    if (d >= shortest && diff[d] < diff[best]) best = d
    if (d > shortest && diff[d - 1] < 0.16 && diff[d] >= diff[d - 1]) {
      best = d - 1
      break
    }
  }
  if (best > longest || diff[best] > 0.27) return 0
  const a = diff[best - 1], b = diff[best], c = diff[best + 1]
  if (a < b || c < b) return 0
  return best + clamp(0.5 * (a - c) / (a + c - 2 * b || 1), -0.5, 0.5)
}

function track(samples) {
  const x = new Float32Array(Math.floor(samples.length / decimation))
  for (let k = 1; k < x.length - 1; k++) {
    const i = k * decimation
    x[k] = (samples[i - 3] + 3 * samples[i - 2] + 6 * samples[i - 1] +
      7 * samples[i] + 6 * samples[i + 1] + 3 * samples[i + 2] + samples[i + 3]) / 27
  }
  const frames = []
  let loudest = 0
  const diff = new Float64Array(longest + 2)
  for (let at = 135; at + 135 < x.length; at += step / decimation) {
    let power = 0
    for (let k = at - 60; k < at + 60; k++) power += x[k] ** 2
    loudest = Math.max(power, loudest)
    frames.push({ at: at * decimation, power, pitch: 0, shift: 0 })
  }
  for (const f of frames) {
    if (f.power < Math.max(0.00012, loudest * 0.0016)) continue
    const d = period(x, f.at / decimation, diff)
    if (d) f.pitch = semitones(rate / d)
  }
  // Reject isolated estimates that disagree with nearby voiced frames.
  const pitches = frames.map(f => f.pitch)
  for (const [i, f] of frames.entries()) {
    if (!f.pitch) continue
    const near = pitches.slice(Math.max(0, i - 2), i + 3)
      .filter(p => p && Math.abs(p - f.pitch) < 3)
    f.pitch = near.length >= 3 ? middle(near) : 0
  }
  return frames.filter(f => f.pitch)
}

function valid(span, length) {
  return Array.isArray(span) && span.length === 2 && span.every(Number.isInteger) &&
    span[0] >= 0 && span[1] <= length && span[1] - span[0] >= 12 * step
}
const within = (frames, span) => frames.filter(f => f.at >= span[0] && f.at < span[1])
const center = frames => middle(frames.map(f => f.pitch))
function contour(frames) {
  return frames.map((f, i) => {
    const window = frames.slice(Math.max(0, i - 4), i + 5)
    let sum = 0, weight = 0
    for (const g of window) {
      const w = Math.max(0, 5 - Math.abs(g.at - f.at) / step)
      sum += w * g.pitch
      weight += w
    }
    return sum / weight
  })
}

// Pair voiced progress inside each translation group. Silence, fricatives and
// uncertain frames cannot pull the pitch target down to zero. Retain the
// Bulgarian register and limit both the phrase offset and total shift.
function guide(source, target, offset) {
  const en = contour(source), bg = contour(target)
  const srcMid = center(source), dstMid = center(target)
  const lift = clamp(0.48 * (srcMid - dstMid - offset), -2, 2)
  for (const [i, frame] of target.entries()) {
    const p = i * (en.length - 1) / (target.length - 1)
    const goal = mix(en[Math.floor(p)], en[Math.ceil(p)], p % 1) - srcMid
    const delta = goal - (bg[i] - dstMid)
    frame.shift = clamp(0.8 * delta + lift, -3.5, 3.5)
  }
}

function interpolate(frames, t, key) {
  const p = clamp((t - frames[0].at) / step, 0, frames.length - 1)
  return mix(frames[Math.floor(p)][key], frames[Math.ceil(p)][key], p % 1)
}

// Align consecutive marks to the local waveform. Search only close to the
// predicted period so a harmonic cannot halve or double the period.
function nextMark(x, current, expected, direction) {
  const radius = Math.ceil(expected * 0.14)
  const half = Math.floor(expected * 0.42)
  let best = -Infinity, next = 0
  for (let k = -radius; k <= radius; k++) {
    const candidate = current + direction * (Math.round(expected) + k)
    if (candidate < half || candidate + half >= x.length) continue
    let a = 0, b = 0, ab = 0
    for (let j = -half; j <= half; j += 2) {
      const u = x[current + j], v = x[candidate + j]
      a += u * u
      b += v * v
      ab += u * v
    }
    const fit = ab / Math.sqrt(a * b + 1e-18) - 0.06 * (k / radius) ** 2
    if (fit > best) { best = fit; next = candidate }
  }
  return next
}

function shiftRun(x, out, frames) {
  const start = frames[0].at, end = frames.at(-1).at
  const pivot = frames.reduce((a, b) => a.power > b.power ? a : b)
  const periodAt = t => SR / ratio(interpolate(frames, t, 'pitch'))
  let anchor = pivot.at
  const half = Math.round(periodAt(anchor) / 2)
  for (let i = Math.max(start, anchor - half); i <= Math.min(end, pivot.at + half); i++)
    if (Math.abs(x[i]) > Math.abs(x[anchor])) anchor = i

  const marks = [anchor]
  for (const dir of [-1, 1]) {
    let mark = anchor
    for (;;) {
      const next = nextMark(x, mark, periodAt(mark), dir)
      if (!next || next < start || next > end) break
      marks.push(next)
      mark = next
    }
  }
  if (marks.length < 4) return false
  marks.sort((a, b) => a - b)
  const weights = new Float32Array(end - start + 1)
  const sum = new Float32Array(weights.length)
  // Place overlapping pitch periods on a new pulse train. Pick the nearest
  // source mark at each step, keeping word timing and total duration fixed.
  // Integrate the requested change on the *measured* glottal cycles. This
  // keeps zero shift aligned even when neighbouring cycles vary in length.
  const rates = marks.map(t => ratio(interpolate(frames, t, 'shift')))
  const phase = [0]
  for (let i = 1; i < rates.length; i++)
    phase.push(phase[i - 1] + (rates[i - 1] + rates[i]) / 2)
  let interval = 0
  for (let cycle = 0; cycle <= Math.round(phase.at(-1)); cycle++) {
    while (interval < marks.length - 2 && phase[interval + 1] < cycle) interval++
    const u = (cycle - phase[interval]) / (phase[interval + 1] - phase[interval])
    const target = mix(marks[interval], marks[interval + 1], u)
    const index = u < 0.5 ? interval : interval + 1
    const source = marks[index]
    const base = periodAt(source)
    const left = index ? source - marks[index - 1] : Math.round(base)
    const right = index + 1 < marks.length ? marks[index + 1] - source : Math.round(base)
    const pos = Math.round(target)
    for (let j = Math.max(-left, start - pos); j <= Math.min(right, end - pos); j++) {
      const w = 0.5 + 0.5 * Math.cos(Math.PI * j / (j < 0 ? left : right))
      weights[pos + j - start] += w
      sum[pos + j - start] += w * x[source + j]
    }
  }
  const fade = Math.min(300, (end - start) / 4)
  for (let i = start; i <= end; i++) {
    const k = i - start
    if (weights[k] < 1e-5) continue
    const amount = Math.min(1, k / fade, (end - i) / fade, weights[k] / 0.25)
    out[i] = mix(x[i], sum[k] / weights[k], amount)
  }
  return true
}

export function followIntonation(english, light, regions) {
  const audio = light.slice()
  const unchanged = { audio, applied: false }
  if (!Array.isArray(regions) || !regions.length) return unchanged
  const en = track(english), bg = track(light)
  if (en.length < 10 || bg.length < 10) return unchanged
  const offset = center(en) - center(bg)
  let applied = false
  for (const group of regions) {
    if (!group?.usable || !valid(group.input, english.length) || !valid(group.output, light.length)) continue
    const source = within(en, group.input), target = within(bg, group.output)
    if (source.length < 8 || target.length < 8) continue
    guide(source, target, offset)
    for (let i = 0; i < target.length; ) {
      const first = i++
      while (i < target.length && target[i].at === target[i - 1].at + step &&
        Math.abs(target[i].pitch - target[i - 1].pitch) < 3) i++
      const run = target.slice(first, i)
      if (run.length < 6 || !run.some(f => Math.abs(f.shift) > 0.3)) continue
      if (shiftRun(light, audio, run)) applied = true
    }
  }
  return { audio, applied }
}
