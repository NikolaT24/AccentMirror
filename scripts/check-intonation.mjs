// Run with node scripts/check-intonation.mjs. This measures pitch movement only.
// No pitch, voicing or confidence estimates are taken from the transfer code.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { followIntonation } from '../dist/intonation.mjs'
import { readWav } from '../dist/wav.mjs'

const sr = 22050
const median = values => {
  const x = values.slice().sort((a, b) => a - b)
  return (x[Math.floor((x.length - 1) / 2)] + x[Math.floor(x.length / 2)]) / 2
}

// Independent autocorrelation on 48 ms frames, averaged down to 7350 Hz.
// Reject weak or aperiodic frames. The first strong local maximum avoids
// choosing integer multiples of an otherwise well-resolved period.
function pitch(samples, start) {
  const x = new Float64Array(352)
  let power = 0
  for (let k = 0; k < x.length; k++) {
    const j = start + 3 * k
    x[k] = (samples[j] + samples[j + 1] + samples[j + 2]) / 3
    power += x[k] ** 2
  }
  if (power < x.length * 0.006 ** 2) return null
  const r = new Float64Array(107)
  let best = 0
  for (let lag = 17; lag < r.length; lag++) {
    let a = 0, b = 0, ab = 0
    for (let k = lag; k < x.length; k++) {
      a += x[k] ** 2
      b += x[k - lag] ** 2
      ab += x[k] * x[k - lag]
    }
    r[lag] = ab / Math.sqrt(a * b || 1)
    best = Math.max(best, r[lag])
  }
  for (let lag = 18; lag + 1 < r.length; lag++) {
    const a = r[lag - 1], b = r[lag], c = r[lag + 1]
    if (b < Math.max(0.7, best * 0.9) || a >= b || c > b) continue
    const period = lag + (a - c) / (2 * (a + c - 2 * b))
    return 12 * Math.log2(sr / 3 / period)
  }
  return null
}

// Use the same voiced frame positions on both versions of the Bulgarian clip.
// Relative movement cancels any constant difference in speaker pitch.
function movements(clips, [start, end]) {
  const tracks = clips.map(() => [])
  for (let i = start; i + 1056 <= end; i += 220) {
    const frame = clips.map(x => pitch(x, i))
    if (frame.every(Number.isFinite)) frame.forEach((v, k) => tracks[k].push(v))
  }
  const n = Math.floor(tracks[0].length / 3)
  return n < 3 ? null : tracks.map(t => median(t.slice(-n)) - median(t.slice(0, n)))
}

function measure(english, light, regions) {
  const { audio } = followIntonation(english.slice(), light.slice(), regions)
  assert.equal(audio.length, light.length)
  assert(audio.every(x => Number.isFinite(x) && Math.abs(x) <= 1))
  const rows = []
  for (const { input, output, usable } of regions) {
    if (!usable) continue
    const goal = movements([english], input)
    const pair = movements([light, audio], output)
    if (!goal || !pair) continue
    rows.push({ before: Math.abs(goal[0] - pair[0]), after: Math.abs(goal[0] - pair[1]) })
  }
  return rows
}

// Three vowel-like pulses with distinct harmonic envelopes and a quiet hiss.
// The English and Bulgarian stand-ins have different registers and durations.
function pulses(hz, glide, duration, seed) {
  let phase = seed
  return Float32Array.from({ length: Math.round(duration * sr) }, (_, i) => {
    const t = i / (duration * sr)
    phase += 2 * Math.PI * hz * 2 ** (glide * (t - 0.5) / 12) / sr
    const env = Math.min(1, 16 * t, 16 * (1 - t)) * (0.63 - 0.37 * Math.cos(6 * Math.PI * t))
    seed = (1664525 * seed + 1013904223) >>> 0
    return env * (0.16 * Math.sin(phase) + 0.08 * Math.cos(2 * phase) +
      (0.04 + 0.02 * Math.sin(8 * t)) * Math.sin(5 * phase)) + 0.004 * (seed / 2 ** 32 - 0.5)
  })
}

function report(name, rows, total) {
  const mean = key => (rows.reduce((s, row) => s + row[key], 0) / rows.length).toFixed(3)
  console.log(name, rows.length + '/' + total, rows.length
    ? 'before ' + mean('before') + '  after ' + mean('after') : 'insufficient voiced frames')
}

console.log('Scorable groups and mean absolute pitch movement error in semitones')
const moving = [], flat = []
for (const [source, target] of [[114, 184], [172, 127], [224, 168]]) {
  for (const glide of [-5, -3, 0, 3, 5]) {
    const en = pulses(source, glide, 1.14, 17)
    const bg = pulses(target, 0, 1.33, 83)
    const regions = [{ input: [0, en.length], output: [0, bg.length], usable: true }]
    const [row] = measure(en, bg, regions)
    assert(row, 'Lost a synthetic voiced track')
    if (glide) moving.push(row)
    else flat.push(row)
  }
}
report('Synthetic rises and falls', moving, 12)
report('Synthetic flat controls', flat, 3)

const load = name => readFileSync(new URL('../dist/audio/demo/' + name, import.meta.url))
const clip = name => readWav(new Uint8Array(load(name + '.wav')).buffer)
const groups = JSON.parse(load('light-regions.json'))
const combined = []
for (const [i, regions] of groups.entries()) {
  const id = i + 1
  const rows = measure(clip(id), clip(id + '-1'), regions)
  combined.push(...rows)
  report('Demo ' + id, rows, regions.length)
}
report('All synthetic demo phrases', combined, groups.flat().length)

// Guard coverage as well as mean error. Dropping hard examples must not
// improve the result. Bounds allow some variation after re-rendering demos.
function improves(rows, limit) {
  const total = key => rows.reduce((sum, row) => sum + row[key], 0)
  return total('after') < total('before') * limit
}
assert(improves(moving, 0.5), 'Synthetic pitch movement did not follow the source')
assert(flat.every(row => row.after < 0.1), 'Introduced movement on a flat source')
assert.equal(combined.length, groups.flat().length, 'Missing a matched demo phrase')
assert(improves(combined, 0.8), 'Insufficient improvement on paired demo phrases')
