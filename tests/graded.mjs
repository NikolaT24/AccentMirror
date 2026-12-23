// Graded same-voice perturbations for regression tests. No scoring code or model outputs.
// The local vowel and consonant edits use the bundled LJ Speech Piper voice. See scripts/english/generate.py.
import { readFileSync } from 'node:fs'
import { SR, HOP, hann, rev, transform } from '../dist/speech.mjs'
import { readWav } from '../dist/wav.mjs'

const audio = new URL('../dist/audio/', import.meta.url)
const times = JSON.parse(readFileSync(new URL('timing.json', audio), 'utf8'))
const load = name => readWav(Uint8Array.from(readFileSync(new URL(name + '.wav', audio))).buffer)

// Word index, fractions of original word, fractions of the donor. Approximate
// hand-selected windows within known word boundaries, not forced phone labels.
// Controls transfer the same intended sound across the two synthesized readings.
// A negative donor index means to borrow a vowel from the ORIGINAL take instead
// of the slightly slower demo. This avoids using a nearly silent donor for "it".
const edits = {
  1: [
    ['consonant', 'went /w/ → /v/', 2, 0, .26, 0, .13],
    ['consonant', 'the /ð/ → /d/', 4, 0, .32, 0, .26],
    ['vowel', 'milk /ɪ/ → /i/', 10, .09, .32, .09, .31],
    ['control', 'I', 1, .06, .86, .06, .86],
  ],
  2: [
    ['consonant', 'will /w/ → /v/', 3, 0, .25, 0, .23],
    ['consonant', 'the /ð/ → /d/', 5, 0, .34, 0, .29],
    ['vowel', 'will /ɪ/ → /i/', 3, .25, .6, .23, .56],
    ['control', 'take', 4, .2, .65, .21, .66],
  ],
  3: [
    ['consonant', 'loves /z/ → /s/', 2, .64, .93, .61, .93],
    ['consonant', 'the /ð/ → /d/', 7, 0, .39, 0, .35],
    ['vowel', 'sister /ɪ/ → /i/ from read', 1, .13, .29, .22, .53, -4],
    ['control', 'read (steady vowel only)', 4, .23, .55, .19, .41],
  ],
  4: [
    ['consonant', 'what /w/ → /v/', 4, 0, .24, 0, .21],
    ['consonant', 'is /z/ → /s/', 7, .39, .75, .39, .75],
    ['vowel', 'tell /ɛ/ → /ɪ/ from is', 2, .24, .69, .03, .29, -7],
    ['control', 'tell', 2, .24, .69, .22, .68],
  ],
}

function sample(name, word, fraction) {
  const t = times[name]
  return Math.round(SR * (t[word] + fraction * (t[word + 1] - t[word])))
}

export function fixtureRegions(id, kind = 'all') {
  if (!Object.hasOwn(edits, id)) throw new RangeError('Choose a prompt from 1 to 4.')
  if (!['all', 'vowel', 'consonant', 'control'].includes(kind)) throw new RangeError('Unknown edit kind.')
  return edits[id].filter(([type]) => kind === 'all' ? type !== 'control' : type === kind)
    .map(([type, label, word, a, b, u, v, donor = word]) => {
      const file = donor < 0 ? String(id) : 'demo/' + id
      return { type, label, word, start: sample(id, word, a), end: sample(id, word, b),
        file, from: sample(file, Math.abs(donor), u), to: sample(file, Math.abs(donor), v) }
    })
}

const N = hann.length
function frame(x, center) {
  const re = new Float64Array(N), im = new Float64Array(N)
  for (let i = 0; i < N; i++) re[rev[i]] = (x[center + i - N / 2] ?? 0) * hann[i]
  transform(re, im)
  // Smooth power over at least 280 Hz to retain source pitch and harmonics.
  const sum = new Float64Array(N / 2 + 2)
  for (let k = 0; k <= N / 2; k++) sum[k + 1] = sum[k] + re[k] ** 2 + im[k] ** 2
  const power = sum[N / 2 + 1] || 1
  const shape = new Float64Array(N / 2 + 1)
  for (let k = 0; k <= N / 2; k++) {
    const radius = Math.max(6, Math.round(.09 * k))
    shape[k] = (sum[Math.min(N / 2, k + radius) + 1] - sum[Math.max(0, k - radius)]) / power + 1e-6
  }
  return { re, im, shape }
}

function patch(x, donor, { start, end, from, to }, strength) {
  const len = end - start, y = new Float64Array(len)
  for (let c = start - HOP; c < end + N / 2; c += HOP) {
    const pos = Math.min(1, Math.max(0, (c - start) / len))
    const { re, im, shape } = frame(x, c)
    const target = frame(donor, Math.round(from + (to - from) * pos)).shape
    const a = new Float64Array(N), b = new Float64Array(N)
    for (let k = 0; k < N; k++) {
      const bin = Math.min(k, N - k)
      // Bound the local filter at ±18 dB. No phase or pitch is copied.
      const gain = Math.max(.125, Math.min(8, Math.sqrt(target[bin] / shape[bin])))
      a[rev[k]] = re[k] * gain
      b[rev[k]] = im[k] * gain
    }
    transform(a, b, -1)
    for (let i = 0; i < N; i++) {
      const j = c + i - N / 2 - start
      if (j >= 0 && j < len) y[j] += a[i] * hann[i] / (N * 1.5)
    }
  }

  // With a raised-cosine taper, solve for a positive gain on the filtered
  // component that preserves total energy inside THIS region at every dose.
  const fade = Math.min(len / 3, Math.round(.008 * SR))
  let aa = 0, ab = 0, bb = 0
  const dry = new Float64Array(len)
  for (let i = 0; i < len; i++) {
    const w = strength * (.5 - .5 * Math.cos(Math.PI * Math.min(1, i / fade, (len - 1 - i) / fade)))
    const orig = x[start + i]
    dry[i] = orig * (1 - w)
    y[i] *= w
    aa += y[i] ** 2
    ab += dry[i] * y[i]
    bb += dry[i] ** 2 - orig ** 2
  }
  const gain = -bb / (ab + Math.sqrt(ab * ab - aa * bb))
  for (let i = 0; i < len; i++) y[i] = dry[i] + gain * y[i]
  return y
}

export function gradedFixture(id, strength, kind = 'all') {
  if (!(Number.isFinite(strength) && strength >= 0 && strength <= 1)) throw new RangeError('Strength must be 0…1.')
  const regions = fixtureRegions(id, kind)
  const x = load(id)
  if (strength <= Number.EPSILON) return x
  const demo = load('demo/' + id)
  const output = x.slice()
  for (const r of regions) output.set(patch(x, r.file === String(id) ? x : demo, r, strength), r.start)
  return output
}

// An independent stress test across speakers. Exchange spectral envelopes
// of successive word centres in the same take, leaving the timing intact.
// These deliberately broad changes need not resemble any natural accent.
export function swappedCentres(key, strength) {
  const x = load(key).map(v => 0.25 * v) // Equal headroom at every edit strength.
  if (!strength) return x
  const output = x.slice()
  const n = times[key].length - 1
  for (let word = 1; word < n - 1; word++) {
    const next = word === n - 2 ? 1 : word + 1
    const region = {
      start: sample(key, word, .2), end: sample(key, word, .8),
      from: sample(key, next, .2), to: sample(key, next, .8),
    }
    output.set(patch(x, x, region, strength), region.start)
  }
  return output
}
