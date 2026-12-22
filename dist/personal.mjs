// Estimate local sound differences from a guided English reading. Coordinates
// within translated phrase groups are approximate, not phoneme labels.
import { unpad, SR, HOP, sec, clamp, spectrum, transform, rev, hann } from './speech.mjs'

const N = 1024
const centers = [180, 370, 580, 820, 1100, 1430, 1800, 2220, 2710, 3280, 3980, 4820, 5840, 7100]
const bins = centers.map((hz) => Math.round((hz * N) / SR))
const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0
const mix = (a, b, t) => a + (b - a) * t
const lookup = Array.from({ length: 513 }, (_, i) => {
  const b = clamp(bins.findLastIndex((v) => i >= v), 0, bins.length - 2)
  const fraction = clamp((i - bins[b]) / (bins[b + 1] - bins[b]), 0, 1)
  const taper = clamp(Math.min(i / bins[0], (385 - i) / (385 - bins.at(-1))), 0, 1)
  return [b, fraction, taper]
})

// Average power across overlapping bands, removing spectrum()'s numerical
// floor and imposing a relative floor to avoid amplifying quiet noise.
function envelope(s, hop) {
  const t = clamp(Math.round(hop), 0, s.length / 513 - 1) * 513
  const bands = bins.map((b, j) => {
    const left = bins[j - 1] ?? 3, right = bins[j + 1] ?? 383
    let power = 0
    for (let k = left + 1; k < right; k++) {
      const weight = k < b ? (k - left) / (b - left) : (right - k) / (right - b)
      power += weight * Math.max(0, s[t + k] ** 2 - 1e-6)
    }
    return power * 2 / (right - left)
  })
  const floor = Math.max(1e-12, Math.max(...bands) * 1e-4)
  const db = bands.map((v) => 10 * Math.log10(v + floor))
  const center = db.reduce((a, b) => a + b, 0) / db.length
  return db.map((v) => v - center)
}

function trajectory(spec, input, reference, match) {
  const { ref, map } = match
  const target = spectrum(unpad(reference))
  const peak = Math.max(...input.levels)
  const frames = ref.frames.map((f, index) => {
    const t = Math.round(map[index])
    const x = envelope(spec, t), y = envelope(target, f.t)
    const power = input.levels[t] / peak
    const weight = clamp(Math.min((power - 0.036) / 0.09, (f.energy - 0.16) / 0.29), 0, 1)
    return { weight, db: x.map((v, k) => v - y[k]) }
  })
  const active = frames.filter((f) => f.weight > 0.5)
  const bias = bins.map((_, k) => median(active.map((f) => f.db[k])))
  // Suppress static voice/room colour and small differences. The match
  // score is only a gate. It never sets the size of the effect.
  return frames.map((frame, i) => {
    const near = frames.slice(Math.max(0, i - 2), i + 3)
    const smooth = bins.map((_, b) => {
      let sum = 0, weight = 0
      for (const f of near) {
        const w = f.weight * (f === frame ? 2 : 1)
        sum += w * clamp(f.db[b] - bias[b], -12, 12)
        weight += w
      }
      return sum / Math.max(weight, 1)
    })
    return smooth.map((v) => {
      const change = Math.sign(v) * Math.max(0, Math.abs(v) - 1.25)
      return frame.weight * clamp(0.74 * change, -5, 5)
    })
  })
}

// A recording of the reference with additive background noise can look very
// different in quiet frequency bands. Check for the same waveform at a single
// delay and gain. Distinct readings normally fail the sparse check immediately.
function sameWaveform(samples, reference, match) {
  const ref = unpad(reference)
  const center = Math.round(HOP * median(match.ref.frames.map((f, k) => match.map[k] - f.t)))
  const stride = Math.max(1, Math.floor(ref.length / 512))
  let best = 0, lag = 0
  for (let d = center - 2 * HOP; d <= center + 2 * HOP; d++) {
    let xx = 0, yy = 0, xy = 0
    for (let k = 0; k < ref.length; k += stride) {
      const x = samples[k + d] ?? 0, y = ref[k]
      xx += x * x
      yy += y * y
      xy += x * y
    }
    const similarity = xy * xy / (xx * yy)
    if (similarity > best) {
      best = similarity
      lag = d
    }
  }
  if (best < 0.95) return false

  // Verify with every sample. Demand at least 98% shared energy and reject
  // concentrated residuals, which can be a real edit to just one syllable.
  const start = Math.max(0, -lag), end = Math.min(ref.length, samples.length - lag)
  if (end - start < 0.7 * Math.max(samples.length, ref.length)) return false
  let xx = 0, yy = 0, xy = 0
  for (let i = start; i < end; i++) {
    const x = samples[i + lag], y = ref[i]
    xx += x * x
    yy += y * y
    xy += x * y
  }
  if (!xx || !yy || xy * xy < 0.98 * xx * yy) return false
  const gain = xy / yy
  const residual = Math.max(1e-12, (xx - gain * xy) / (end - start))
  const window = 8 * HOP
  for (let i = start; i < end; i += window) {
    let power = 0
    for (let k = i; k < Math.min(end, i + window); k++)
      power += (samples[k + lag] - gain * ref[k]) ** 2
    if (power > 4 * residual * window) return false
  }
  return true
}

export function measure({ samples, input, spec, match, reference, line, times, offset, rawLength }) {
  const { ref, map } = match
  const field = trajectory(spec, input, reference, match)
  const indices = line.enCuts.map((word) =>
    clamp(Math.round((times[word] / sec - ref.start) / 2), 0, map.length - 1),
  )
  const source = indices.map((k) => clamp(offset + Math.round(map[k] * HOP), 0, rawLength))
  source[0] = clamp(offset + input.start * HOP, 0, rawLength)
  source[source.length - 1] = clamp(offset + input.end * HOP, 0, rawLength)
  const refCuts = line.enCuts.map((word) => Math.round(times[word] * SR))
  const phrase = (text, cuts, i) => text.split(' ').slice(cuts[i], cuts[i + 1]).join(' ')
  const regions = indices.slice(1).map((end, i) => {
    const start = indices[i]
    const path = field.slice(start, end + 1)
    const usable = end > start && source[i + 1] - source[i] >= 3 * HOP
    if (!usable) path.forEach((_, j) => { path[j] = bins.map(() => 0) })
    const magnitude = Math.sqrt(path.reduce((s, row) =>
      s + row.reduce((z, v) => z + v * v, 0), 0) / (path.length * bins.length))
    return {
      en: phrase(line.en, line.enCuts, i),
      bg: phrase(line.bg, line.bgCuts, i),
      input: source.slice(i, i + 2),
      reference: refCuts.slice(i, i + 2),
      magnitude: Math.round(magnitude * 100) / 100,
      usable, path,
    }
  })
  // Tiny differences can be caused by the offset of an otherwise identical
  // take relative to analysis hops. Require one region above this floor.
  if (regions.every(r => r.magnitude <= 0.30) || sameWaveform(samples, reference, match)) {
    for (const region of regions) {
      region.magnitude = 0
      region.path = [bins.map(() => 0)]
    }
  }
  return regions
}

// Normalized overlap-add. Apply real, even gains to the complex spectrum so
// the phase of each bin is untouched. Keep each window's original energy.
export function colour(audio, regions, cuts) {
  if (!regions.some((r) => r.magnitude > 0)) return audio.slice()
  const out = new Float32Array(audio.length)
  const norm = new Float32Array(audio.length)
  const re = new Float32Array(N), im = new Float32Array(N)
  const real = new Float32Array(N), imag = new Float32Array(N)
  const gains = new Float32Array(513)
  let group = 0
  for (let pos = -N + HOP; pos < audio.length; pos += HOP) {
    const mid = pos + N / 2
    while (group + 1 < regions.length && mid >= cuts[group + 1]) group++
    const { path } = regions[group]
    const progress = clamp((mid - cuts[group]) / Math.max(1, cuts[group + 1] - cuts[group]), 0, 1)
    const t = progress * (path.length - 1)
    const left = path[Math.floor(t)], right = path[Math.ceil(t)]
    const amplitude = left.map((v, k) => 10 ** (mix(v, right[k], t % 1) / 20))
    im.fill(0)
    for (let k = 0; k < N; k++) re[rev[k]] = (audio[pos + k] ?? 0) * hann[k]
    transform(re, im)
    let before = 1e-15, after = 1e-15
    for (let k = 0; k <= N / 2; k++) {
      const [b, fraction, taper] = lookup[k]
      const gain = mix(1, mix(amplitude[b], amplitude[b + 1], fraction), taper)
      gains[k] = gain
      const power = (re[k] ** 2 + im[k] ** 2) * (k === 0 || k === N / 2 ? 1 : 2)
      before += power
      after += power * gain * gain
    }
    const scale = Math.sqrt(before / after)
    for (let k = 0; k < N; k++) {
      const g = gains[Math.min(k, N - k)] * scale
      real[rev[k]] = re[k] * g
      imag[rev[k]] = im[k] * g
    }
    transform(real, imag, -1)
    for (let k = Math.max(0, -pos); k < Math.min(N, audio.length - pos); k++) {
      out[pos + k] += real[k] * hann[k] / N
      norm[pos + k] += hann[k] ** 2
    }
  }
  let peak = 0
  for (let i = 0; i < out.length; i++) {
    out[i] /= norm[i]
    peak = Math.max(peak, Math.abs(out[i]))
  }
  if (!Number.isFinite(peak)) throw Error('Try a clearer recording.')
  if (peak > 0.95) for (let i = 0; i < out.length; i++) out[i] *= 0.95 / peak
  return out
}

export function describeRegions(regions, cuts) {
  return regions.map(({path, ...region}, i) => ({...region, output: cuts.slice(i, i + 2)}))
}
