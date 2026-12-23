export const SR = 22050
export const HOP = 256
const N = 1024
export const sec = HOP / SR
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length)
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / Math.max(1, a.length))
const make = (n, fn) => Float32Array.from({ length: n }, (_, i) => fn(i))
const hann = make(N, (i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
const cos = make(N / 2, (i) => Math.cos((2 * Math.PI * i) / N))
const sin = make(N / 2, (i) => -Math.sin((2 * Math.PI * i) / N))
const rev = make(N, (i) =>
  parseInt(i.toString(2).padStart(10, '0').split('').reverse().join(''), 2),
)

// Input is bit-reversed. Inverse scaling is left to the synthesis window.
export function transform(re, im, direction = 1) {
  for (let span = 1; span < N; span *= 2) {
    const step = N / (2 * span)
    for (let b = 0; b < N; b += 2 * span) {
      for (let j = b, k = 0; j < b + span; j++, k += step) {
        const y = j + span
        const a = re[y] * cos[k] - im[y] * direction * sin[k],
          v = re[y] * direction * sin[k] + im[y] * cos[k]
        re[y] = re[j] - a
        im[y] = im[j] - v
        re[j] += a
        im[j] += v
      }
    }
  }
}
export { hann, rev }

// Match the converter's periodic Hann STFT, including reflection at both ends.
export function spectrum(x) {
  const count = Math.floor(x.length / HOP)
  const result = new Float32Array(count * 513)
  const re = new Float32Array(N),
    im = new Float32Array(N)
  for (let t = 0; t < count; t++) {
    im.fill(0)
    for (let i = 0; i < N; i++) {
      let j = Math.abs(t * HOP + i - 384)
      if (j >= x.length) j = 2 * x.length - j - 2
      re[rev[i]] = x[j] * hann[i]
    }
    transform(re, im)
    for (let k = 0; k <= 512; k++) result[t * 513 + k] = Math.sqrt(re[k] ** 2 + im[k] ** 2 + 1e-6)
  }
  return result
}

// Remove digital padding before estimating DC or choosing the STFT grid.
// Even a few silent samples can move the speech gate across a hop boundary
// and change which alternate frames are compared. Keep interior pauses and
// nonzero room tone for the existing activity detector.
export function unpad(input) {
  const first = input.findIndex((v) => v !== 0)
  if (first < 0)
    throw Error('Very little sound came through. Move closer to the microphone and try again.')
  return input.subarray(first, input.findLastIndex((v) => v !== 0) + 1)
}

// A fixed fraction of the peak alone can count steady room noise as speech.
// Estimate the floor from the quietest 5% of hops. Cap the adjustment for
// tightly cropped takes that provide little or no background to measure.
function activityThreshold(levels, peak, fraction) {
  const quiet = levels.slice().sort((a, b) => a - b)[Math.floor(levels.length * 0.05)]
  return Math.max(peak * fraction, Math.min(peak * 0.12, quiet * 1.65))
}

export function prepare(raw, info) {
  if (!raw.length || raw.length > SR * 15.1)
    throw Error('Use an English clip up to 15 seconds long.')
  const input = unpad(raw)
  const dc = mean(input)
  const x = input.map((v) => v - dc)
  const levels = make(Math.floor(x.length / HOP), (i) => rms(x.subarray(i * HOP, (i + 1) * HOP)))
  const peak = Math.max(...levels)
  if (!Number.isFinite(peak) || peak < 0.002)
    throw Error('Very little sound came through. Move closer to the microphone and try again.')
  const gate = Math.max(activityThreshold(levels, peak, 0.045), 0.0007)
  const start = levels.findIndex((v) => v > gate),
    end = levels.findLastIndex((v) => v > gate) + 1
  const loud = levels.filter((v) => v > gate)
  if (loud.length * sec < 0.42 || (end - start) * sec < 0.8)
    throw Error('That was a little short. Read the whole sentence in one take.')
  if (input.reduce((s, v) => s + (Math.abs(v) >= 0.999), 0) / input.length > 0.075)
    throw Error('The audio is clipping. Move away from the microphone and try again.')
  const offset = Math.max(0, start - 7) * HOP
  if (info) info.offset = (input.byteOffset - raw.byteOffset) / raw.BYTES_PER_ELEMENT + offset
  const trimmed = x.slice(offset, (end + 8) * HOP)
  const loudMean = mean(loud)
  if (rms(loud.map((v) => v - loudMean)) / loudMean < 0.14)
    throw Error('I heard a steady sound. Try speaking in a quieter room.')
  const gain = Math.min(
    20,
    0.08 / rms(trimmed),
    0.99 / trimmed.reduce((m, v) => Math.max(m, Math.abs(v)), 0),
  )
  return trimmed.map((v) => v * gain)
}

const bands = 26
const hzToMel = (f) => Math.log(1 + f / 700)
const boundaries = make(
  bands + 2,
  (i) =>
    (700 * (Math.exp(hzToMel(70) + ((hzToMel(7600) - hzToMel(70)) * i) / (bands + 1)) - 1) * N) /
    SR,
)
const weights = Array.from({ length: bands }, (_, i) => {
  const left = boundaries[i],
    mid = boundaries[i + 1],
    right = boundaries[i + 2]
  return Array.from({ length: Math.floor(right) - Math.floor(left) }, (_, j) => {
    const k = j + 1 + Math.floor(left)
    return [k, Math.min((k - left) / (mid - left), (right - k) / (right - mid))]
  })
})
const basis = Array.from({ length: 12 }, (_, i) =>
  make(bands, (j) => Math.cos((Math.PI * (j + 0.5) * (i + 1)) / bands)),
)

const bandMass = weights.map(band => band.reduce((s, [, w]) => s + w, 0))
const cepstrum = m => basis.map(row => row.reduce((s, v, i) => s + m[i] * v, 0))

export function features(x, spec) {
  // Reference files are indexed directly. A supplied spectrum already shares
  // its coordinate system with the prepared samples.
  if (!spec) {
    x = unpad(x)
    spec = spectrum(x)
  }
  const n = spec.length / 513
  const levels = make(n, (i) => rms(x.subarray(i * HOP, (i + 1) * HOP)))
  const peak = Math.max(...levels)
  const threshold = activityThreshold(levels, peak, 0.048)
  const start = Math.max(0, levels.findIndex((v) => v > threshold) - 2)
  const end = Math.min(n, levels.findLastIndex((v) => v > threshold) + 3)
  // Keep the original features for sentence recognition and playback.
  // For pronunciation, a floor proportional to speech power and band width
  // limits the influence of faint microphone hiss on the log spectrum.
  const floor = 2 * rms(levels.subarray(start, end)) ** 2
  const frames = []
  for (let t = start; t < end; t += 2) {
    const power = weights.map(band =>
      band.reduce((s, [k, w]) => s + w * spec[t * 513 + k] ** 2, 0),
    )
    const c = cepstrum(power.map(v => Math.log(1e-4 + v)))
    const p = cepstrum(power.map((v, i) => Math.log(1e-6 + floor * bandMass[i] + v)))
    frames.push({ t, c, p, energy: clamp(Math.log(1e-6 + levels[t] / peak) / 4 + 1, 0, 1) })
  }
  // Very long pauses can dominate the mean cepstrum and make an incomplete
  // reading appear closer to a shorter reference. Match without the middle
  // of these gaps, retaining original timestamps for playback and timing.
  const speech = []
  let quiet = 0
  for (let i = 0; i < frames.length; ) {
    if (frames[i].energy >= 0.2) {
      speech.push(frames[i++])
      continue
    }
    const start = i
    while (i < frames.length && frames[i].energy < 0.2) i++
    if (i - start >= 8 && start && i < frames.length) {
      quiet += i - start
      speech.push(frames[start], frames[start + 1], frames[i - 2], frames[i - 1])
    } else speech.push(...frames.slice(start, i))
  }
  // Frames are two hops apart. Count separate pauses toward the same
  // 350 ms budget, keeping a short quiet transition on both sides.
  const compact = quiet < 15 ? null : {
    start, end: end - (frames.length - speech.length) * 2,
    frames: normalize(speech.map(f => ({ ...f, c: f.c.slice(), p: f.p.slice() }))),
  }
  return { frames: normalize(frames), levels, start, end, compact }
}

function normalize(frames) {
  for (let i = 0; i < basis.length; i++) {
    const mu = mean(frames.map((f) => f.c[i]))
    const center = mean(frames.map(f => f.p[i]))
    for (const f of frames) {
      f.c[i] -= mu
      f.p[i] -= center
    }
  }
  for (const f of frames) {
    const norm = Math.sqrt(1 + f.c.reduce((s, v) => s + v * v, 0))
    f.c = f.c.map((v) => v / norm)
    const length = Math.hypot(...f.p) || 1
    f.p = f.p.map(v => v / length)
  }
  return frames
}

// Align speech events. Limit the search window so a single loud syllable
// cannot explain a whole recording. Remember the path for the Bulgarian timing.
export function align(input, ref, observe) {
  const a = input.frames,
    b = ref.frames,
    n = a.length,
    m = b.length
  if (!n || !m) throw Error('I couldn’t locate a spoken sentence in this clip.')
  const cost = new Float64Array((n + 1) * (m + 1)).fill(Infinity)
  const step = new Int8Array(cost.length)
  cost[0] = 0
  for (let i = 1; i <= n; i++) {
    for (
      let j = Math.max(1, Math.floor((i / n - 0.31) * m));
      j <= Math.min(m, Math.ceil((i / n + 0.31) * m));
      j++
    ) {
      const x = a[i - 1],
        y = b[j - 1]
      let dot = 0
      for (let k = 0; k < 12; k++) dot += x.c[k] * y.c[k]
      const acoustic = (1 - clamp(dot, -1, 1)) / 2
      const d = acoustic * 0.82 + 0.18 * Math.abs(x.energy - y.energy)
      const idx = i * (m + 1) + j
      const diag = cost[idx - m - 2],
        up = cost[idx - m - 1] + 0.065,
        left = cost[idx - 1] + 0.065
      const best = Math.min(diag, up, left)
      cost[idx] = best + d
      step[idx] = best === diag ? 0 : best === up ? 1 : 2
    }
  }
  let i = n,
    j = m,
    pairs = 0,
    timing = 0,
    dist = 0
  const map = new Float32Array(m),
    counts = new Uint16Array(m)
  while (i && j) {
    const x = a[i - 1],
      y = b[j - 1],
      dir = step[i * (m + 1) + j]
    map[j - 1] += x.t
    counts[j - 1]++
    let dot = 0
    for (let k = 0; k < 12; k++) dot += x.c[k] * y.c[k]
    const difference = (1 - clamp(dot, -1, 1)) / 2
    dist += difference
    if (observe) observe(i - 1, j - 1, difference)
    timing += 0.7 * Math.abs(x.energy - y.energy) + 0.3 * Math.abs(i / n - j / m)
    if (dir !== 2) i--
    if (dir !== 1) j--
    pairs++
  }
  const pace = Math.abs(Math.log((input.end - input.start) / (ref.end - ref.start)))
  const sound = 1 - dist / pairs,
    rhythm = clamp(1 - timing / pairs - 0.35 * pace, 0, 1)
  const score = Math.round(100 * (0.78 * sound + 0.22 * rhythm))
  return {
    score,
    sound: Math.round(100 * sound),
    rhythm: Math.round(100 * rhythm),
    map: map.map((v, k) => v / counts[k]),
    ref,
  }
}

export const lines = [
  {
    en: 'Yesterday I went to the store to buy bread and milk.',
    bg: 'Вчера отидох до магазина да купя хляб и мляко.',
    enCuts: [0, 1, 3, 6, 8, 9, 11],
    bgCuts: [0, 1, 2, 4, 6, 7, 9],
  },
  {
    en: 'Tomorrow morning I will take the train to Sofia.',
    bg: 'Утре сутрин ще пътувам с влак до София.',
    enCuts: [0, 1, 2, 5, 7, 9],
    bgCuts: [0, 1, 2, 4, 6, 8],
  },
  {
    en: 'My sister loves to read books in the park.',
    bg: 'Сестра ми обича да чете книги в парка.',
    enCuts: [0, 2, 3, 5, 6, 9],
    bgCuts: [0, 2, 3, 5, 6, 8],
  },
  {
    en: 'Could you tell me what time it is?',
    bg: 'Може ли да ми кажете колко е часът?',
    enCuts: [0, 2, 4, 8],
    bgCuts: [0, 2, 5, 8],
  },
]
export const voices = [
  ['', 'US · LJ'],
  ['us/a/', 'San Francisco'],
  ['us/b/', 'Iowa'],
  ['uk/a/', 'Southern England A'],
  ['uk/b/', 'Southern England B'],
  ['au/a/', 'Sydney'],
  ['au/b/', 'Australia B'],
  ['scot/a/', 'Edinburgh A'],
  ['scot/b/', 'Edinburgh B'],
]

// A recording of the same fragment twice can match one half of a sentence
// very closely. Check for near-duplicate halves, allowing one frame of drift.
function repeatsHalf(frames) {
  const half = Math.round(frames.length / 2)
  for (let shift = half - 1; shift <= half + 1; shift++) {
    let similarity = 0
    for (let i = shift; i < frames.length; i++) {
      const a = frames[i].c,
        b = frames[i - shift].c
      for (let k = 0; k < a.length; k++) similarity += a[k] * b[k]
    }
    if (similarity / (frames.length - shift) > 0.68) return true
  }
  return false
}

// Inspect the winning alignment on a separate speech-only clock. Pauses
// should neither count as missing words nor fill gaps in a partial reading.
// Preserve the original alignment for playback timing.
function coversSentence(input, ref) {
  const active = (sample) => ({
    ...sample,
    frames: sample.frames.filter((f) => f.energy >= 0.2).map((f, t) => ({ ...f, t })),
  })
  const x = active(input),
    y = active(ref)
  const window = 12
  if (x.frames.length < window || y.frames.length < window || repeatsHalf(x.frames)) return false
  const { map, sound } = align(x, y)
  // A missing beginning or ending can be stretched across the reference.
  // Check its share of active speech independently of pauses and total rate.
  const edge = Math.floor((map.length - 1) * 0.3)
  const minSpan = (x.frames.length - 1) * 0.15
  if (map[edge] - map[0] < minSpan || map.at(-1) - map.at(-1 - edge) < minSpan) return false
  // A quarter-second of the prompt should not collapse to just one or
  // two frame intervals. Allow substantial local variation in speaking rate.
  for (let i = window - 1; i < map.length; i++) {
    if (Math.round(map[i]) - Math.round(map[i - window + 1]) < 3) return false
  }
  // Test whether a fragment explains the input better than the full script.
  // This catches missing beginnings or endings even at a slow speaking rate.
  for (const trimStart of [false, true]) {
    let total = 0
    for (const fraction of [0.2, 0.3]) {
      const n = Math.round(y.frames.length * fraction)
      const frames = trimStart ? y.frames.slice(n) : y.frames.slice(0, -n)
      total += align(x, { ...y, frames }).sound
    }
    if (total / 2 > sound + 2) return false
  }
  // A reversed reading can still beat unrelated prompts on global score.
  const backwards = align({ ...x, frames: x.frames.slice().reverse() }, y)
  return backwards.sound <= sound + 2
}

// Score a new alignment of the noise-limited features only after the
// sentence has passed the independent coverage and quality checks.
function acousticView(sample) {
  return {
    ...sample,
    frames: sample.frames.map(f => ({ c: f.p, energy: f.energy, t: f.t })),
  }
}

// Compare how the spectrum moves over short and longer intervals. The
// fixed spans and spans relative to the reading length share the weight.
function changes(frames) {
  const hops = [2, 4, 8]
  const spans = hops.concat(hops.map(h => Math.max(1, Math.round(h * frames.length / 120))))
  return frames.map((_, i) => spans.map(h => {
    const a = frames[Math.max(0, i - h)].c
    const b = frames[Math.min(frames.length - 1, i + h)].c
    const delta = b.map((v, k) => v - a[k])
    return { delta, length: Math.hypot(...delta) }
  }))
}

function movement(a, b) {
  let total = 0
  for (let h = 0; h < a.length; h++) {
    const x = a[h], y = b[h]
    let dot = 0
    for (let k = 0; k < x.delta.length; k++) dot += x.delta[k] * y.delta[k]
    const norm = x.length * y.length
    const cos = norm > 1e-8 ? clamp(dot / norm, -1, 1) : x.length + y.length < 1e-8 ? 1 : 0
    total += 0.4 * (1 - cos) / 2 + 0.2 * Math.abs(x.length - y.length) / 2
  }
  return total / a.length
}

const references = new WeakMap()

// Keep a raw-WAV reference identical to the compact index, including its
// byte precision. Cache only the fixed bank. Recordings never enter it.
function voice(sample) {
  if (!references.has(sample)) {
    const view = acousticView(sample)
    for (const frame of view.frames) {
      const bytes = frame.c.map(v => Math.round(v * 127))
      const norm = Math.hypot(...bytes) || 1
      frame.c = bytes.map(v => v / norm)
    }
    view.motion = changes(view.frames)
    view.pairs = new WeakMap()
    references.set(sample, view)
  }
  return references.get(sample)
}

function distance(a, b) {
  let total = 0, count = 0
  const { rhythm } = align(a, b, (i, j, difference) => {
    total += 0.4 * difference + movement(a.motion[i], b.motion[j])
    count++
  })
  return { distance: total / count, rhythm }
}

// Some reference voices are consistently easier to match. Estimate this
// effect using only the other prompts and the voices in the two bars.
// Recompute the means when a test explicitly excludes a speaker.
function difficulty(other) {
  const sums = new Map()
  for (const row of other) {
    const a = voice(row.sample)
    const distances = sums.get(row.name) ?? []
    for (const peer of other) {
      if (row.id !== peer.id || row.name === peer.name) continue
      const b = voice(peer.sample)
      if (!a.pairs.has(b)) a.pairs.set(b, distance(a, b).distance)
      distances.push(a.pairs.get(b))
    }
    if (distances.length) sums.set(row.name, distances)
  }
  const average = mean([...sums.values()].map(mean)) || 1
  return new Map([...sums].map(([key, values]) => [key, mean(values) / average]))
}

function pronunciationScores(input, candidates, selected) {
  const take = acousticView(input)
  take.motion = changes(take.frames)
  const other = candidates.filter(r => r.id !== selected && /^(us|uk|scot)\//.test(r.key))
  const scale = difficulty(other)
  // Compare this take against the other sentences to estimate how much
  // similarity the alignment can find even when the words are wrong.
  const baseline = mean(other.map(r => distance(take, voice(r.sample)).distance))
  if (!(baseline > 0)) return []
  return candidates.filter(r => r.id === selected).map(({ name, key, sample }) => {
    const { distance: gap, rhythm } = distance(take, voice(sample))
    const relative = gap / (scale.get(name) || 1)
    const similarity = clamp(1 - (relative / baseline) ** 2, 0, 1)
    const sound = Math.round(100 * similarity)
    const score = Math.round(85 * similarity + 0.15 * rhythm)
    return { name, score, sound, rhythm, key }
  }).sort((a, b) => b.score - a.score || b.sound - a.sound)
}

// A weak match should still let the user hear a simulation. Suppress the
// optional score instead of pretending this alignment is speech recognition.
export function compare(input, candidates, selected) {
  // A nearly uniform level can hide speech under continuous noise. Compare
  // robust percentiles of the original frame levels before removing pauses.
  const levels = input.levels.slice().sort((a, b) => a - b)
  const quiet = levels[Math.floor(levels.length * 0.05)]
  const loud = levels[Math.floor(levels.length * 0.9)]
  input = input.compact ?? input
  const ranks = candidates
    .map(({ id, name, key, sample }) => ({ id, name, key, ...align(input, sample) }))
    .sort((a, b) => b.score - a.score || b.sound - a.sound)
  const best = ranks.find((r) => r.id === selected)
  const alternative = ranks.find((r) => r.id !== selected)
  const ratio = (input.end - input.start) / (best.ref.end - best.ref.start)
  const reliable =
    loud > 0 && loud >= 4 * quiet &&
    best.score >= 72 &&
    best.score >= alternative.score + 2 &&
    ratio > 0.52 &&
    ratio < 1.85 &&
    coversSentence(input, best.ref)
  const scores = reliable ? pronunciationScores(input, candidates, selected) : []
  return { best, scores }
}

// Keep a clock that only runs during speech. Counting a long pause as both
// vowel duration and inserted silence made even distant words slow down.
// Boundary coordinates are half-open in the original and compressed clocks.
function speechClock({ levels, start, end }) {
  const threshold = activityThreshold(levels, Math.max(...levels), 0.043)
  const pauses = []
  const active = new Float32Array(end - start)
  const ticks = new Uint32Array(end - start + 1)
  let length = 0
  for (let pos = start; pos < end; ) {
    const from = pos
    pos++
    if (levels[from] <= threshold) {
      while (pos < end && levels[pos] <= threshold) pos++
    }
    const pause = pos - from >= 15 && from > start + 5 && pos < end - 5
    if (pause) pauses.push({ at: length, length: pos - from })
    for (let t = from; t < pos; t++) {
      if (!pause) active[length++] = levels[t]
      ticks[t + 1 - start] = length
    }
  }
  const speech = active.subarray(0, length)
  const scale = Math.max(1e-6, rms(speech))
  return {
    length,
    time: (t) => ticks[clamp(Math.round(t) - start, 0, end - start)],
    emphasis: (a, b) => (b > a ? rms(speech.subarray(a, b)) / scale : 1),
    gaps(cuts) {
      const gaps = cuts.map(() => 0)
      for (const p of pauses) {
        let idx = 1
        for (let i = 2; i < cuts.length - 1; i++)
          if (Math.abs(cuts[i] - p.at) < Math.abs(cuts[idx] - p.at)) idx = i
        gaps[idx] += Math.min(p.length - 5, 95)
      }
      return gaps
    },
  }
}

// Use matched phrase groups for guided speech and relative time for free speech.
// Insert long pauses after decoding so the model cannot turn a repeated vowel
// into a sustained note. Bound each local stretch to protect intelligibility.
export function plan(input, frames, match, line, enTimes, bgTimes) {
  const take = speechClock(input)
  const reference = match && speechClock(match.ref)
  let src, dst, neutral
  if (match) {
    const { map, ref } = match
    const indices = line.enCuts.map((index) =>
      clamp(Math.round((enTimes[index] / sec - ref.start) / 2), 0, map.length - 1),
    )
    src = indices.map((k) => take.time(map[k]))
    neutral = indices.map((k) => reference.time(ref.frames[k].t))
    // The last analysis frame starts one or two hops before the true end.
    // Use the exclusive end for both spans so self-alignment has unit stretch.
    src[0] = neutral[0] = 0
    src[src.length - 1] = take.length
    neutral[neutral.length - 1] = reference.length
    dst = line.bgCuts.map((index) => Math.min(frames, Math.round(bgTimes[index] / sec)))
    dst[dst.length - 1] = frames
  } else {
    const size = clamp(Math.round(frames / 42), 3, 24)
    src = Array.from({ length: size + 1 }, (_, i) => Math.round((take.length * i) / size))
    dst = src.map((_, i) => Math.round((frames * i) / size))
    neutral = dst
  }
  const pauses = take.gaps(src)
  const known = reference?.gaps(neutral)
  const pieces = []
  for (let i = 1; i < src.length; i++) {
    const length = src[i] - src[i - 1]
    const baseline = neutral[i] - neutral[i - 1]
    const boost = take.emphasis(src[i - 1], src[i])
    const expected = reference?.emphasis(neutral[i - 1], neutral[i]) ?? 1
    const reliable = length > 0 && baseline > 0
    const gain = reliable ? clamp(((0.2 + boost) / (0.2 + expected)) ** 0.48, 0.68, 1.42) : 1
    const stretch = reliable ? length / baseline : 1
    const duration = Math.max(
      2,
      Math.round((dst[i] - dst[i - 1]) * clamp(0.25 + 0.75 * stretch, 0.78, 1.34)),
    )
    const pause = Math.max(0, pauses[i] - (known?.[i] ?? 0))
    pieces.push({ from: dst[i - 1], to: dst[i], duration, gain, pause })
  }
  return pieces
}

export function stretchCode(code, frames, pieces) {
  const width = pieces.reduce((sum, p) => sum + p.duration, 0)
  const out = new Float32Array(width * 192)
  let t = 0
  for (const p of pieces) {
    for (let k = 0; k < p.duration; k++, t++) {
      const col = clamp(
        Math.floor(p.from + ((k + 0.5) * (p.to - p.from)) / p.duration),
        0,
        frames - 1,
      )
      for (let j = 0; j < 192; j++) out[j * width + t] = code[j * frames + col]
    }
  }
  return out
}
export function finish(samples, pieces, boundaries) {
  if (!samples.length || !samples.every(Number.isFinite) || rms(samples) < 0.0001)
    throw Error('The voice model returned no usable sound. Try a clearer reading.')
  const x = samples.slice()
  const gaps = []
  let cursor = 0
  for (const [idx, p] of pieces.entries()) {
    const size = p.duration * HOP
    for (let i = 0; i < size; i++) {
      const mix = Math.min(1, i / 900)
      x[cursor + i] *= (pieces[idx - 1]?.gain ?? p.gain) * (1 - mix) + p.gain * mix
    }
    cursor += size
    if (p.pause) {
      let at = cursor,
        min = Infinity
      for (let k = -6; k <= 6; k++) {
        const point = cursor + k * HOP
        const power = rms(x.subarray(point - HOP, point + HOP))
        if (power < min && point > (gaps.at(-1)?.at ?? 0) + HOP && point < x.length - HOP) {
          at = point
          min = power
        }
      }
      gaps.push({ at, size: p.pause * HOP })
    }
  }
  if (boundaries) {
    let edge = 0, inserted = 0, index = 0
    boundaries.push(0)
    for (const p of pieces) {
      edge += p.duration * HOP
      const gap = p.pause ? gaps[index++] : null
      boundaries.push(gap ? gap.at + inserted + Math.floor(gap.size / 2) : edge + inserted)
      if (gap) inserted += gap.size
    }
  }
  const out = new Float32Array(x.length + gaps.reduce((s, g) => s + g.size, 0))
  let begin = 0,
    offset = 0
  for (const { at, size } of gaps) {
    for (let j = 0; j < HOP; j++) {
      x[at - 1 - j] *= j / HOP
      x[at + j] *= j / HOP
    }
    out.set(x.subarray(begin, at), begin + offset)
    begin = at
    offset += size
  }
  out.set(x.subarray(begin), begin + offset)
  const peak = out.reduce((p, v) => Math.max(p, Math.abs(v)), 0)
  const gain = Math.min(0.93 / peak, 0.078 / rms(x), 4)
  return out.map((v, i) => v * gain * Math.min(1, i / HOP, (out.length - 1 - i) / HOP))
}
