import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync as file } from 'node:fs'
import { features, compare, prepare, spectrum, align, lines, SR, HOP } from '../dist/speech.mjs'
import { catalogue, pack, unpack } from '../dist/reference.mjs'
import { readWav } from '../dist/wav.mjs'
import { measure, colour, describeRegions } from '../dist/personal.mjs'
import { sequence } from '../dist/excerpts.mjs'

const read = name => readWav(new Uint8Array(file('dist/audio/' + name + '.wav')).buffer)
const timing = JSON.parse(file('dist/audio/timing.json'))
const index = file('dist/audio/references.bin')
const refs = unpack(index)
const metadata = JSON.parse(file('dist/audio/demo/regions.json'))
function analyze(raw, ref) {
  const trim = {}, x = prepare(raw, trim)
  const spec = spectrum(x), input = features(x, spec)
  const match = align(input, ref.sample)
  return measure({ samples: x, spec, input, match, reference: read(ref.key), line: lines[ref.id - 1],
    times: timing[ref.key], offset: trim.offset, rawLength: raw.length })
}

test('index agrees with source recordings and rejects incomplete data', () => {
  assert.deepEqual(Buffer.from(pack(catalogue.map(r => features(read(r.key))))), index)
  assert.throws(() => unpack(index.subarray(0, -4)))
  assert.throws(() => unpack(new Uint8Array(24)))
  assert.throws(() => unpack(Buffer.concat([index, index])))
})

test('all 36 reference readings yield a neutral Personal effect, including gain changes', () => {
  for (const ref of refs) {
    const raw = read(ref.key)
    for (const scale of [1, 0.41]) {
      const result = analyze(raw.map(v => scale * v), ref)
      assert(result.every(r => r.magnitude === 0), ref.key)
      assert.deepEqual(colour(raw, result, []), raw)
    }
  }
})

test('phrase playback excludes long silences at either edge', () => {
  const raw = read('1'), padded = new Float32Array(raw.length + 8 * SR)
  padded.set(raw, 4 * SR)
  const regions = analyze(padded, refs[0])
  assert(regions[0].input[0] > 3.9 * SR)
  assert(regions.at(-1).input[1] < padded.length - 3.9 * SR)
})

test('steady noise on 36 reference copies at four levels does not invent an adjustment', () => {
  let seed = 752301
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed / 2 ** 32 - 0.5) * Math.sqrt(12)
  }
  for (const snr of [20, 30, 25, 40]) for (const ref of refs) {
    const raw = read(ref.key)
    const rms = Math.sqrt(raw.reduce((s, v) => s + v * v, 0) / raw.length)
    const noisy = raw.map(v => v + rms * noise() * 10 ** (-snr / 20))
    const label = ref.key + ' at ' + snr + ' dB'
    assert.equal(compare(features(prepare(noisy)), refs, ref.id).scores[0]?.key, ref.key, label)
    assert(analyze(noisy, ref).every(r => r.magnitude === 0), label)
  }
})

test('an edit concentrated in one word survives even with high overall waveform similarity', () => {
  const raw = read('1')
  const altered = raw.map((v, i) => {
    const t = i / SR
    if (t <= timing[1][8] || t >= timing[1][9]) return v
    return v + 0.01 * Math.sin(2 * Math.PI * 3200 * t)
  })
  const profile = analyze(altered, refs[0])
  assert(profile[4].magnitude > 0.5)
  assert.equal(profile[0].magnitude, 0)
})

test('an isolated high-frequency change is localized to the matching phrase', () => {
  const raw = read('1')
  const altered = raw.map((v, i) => {
    const t = i / SR
    if (t <= timing[1][3] || t >= timing[1][6]) return v
    return 0.5 * (v - (raw[i - 1] ?? 0) * 0.98)
  })
  const results = analyze(altered, refs[0])
  assert(results[2].magnitude > 0.5)
  assert.equal(results[0].magnitude, 0)
  assert.equal(results.at(-1).magnitude, 0)
  assert(results.every(r => r.path.every(row => row.every(db => Math.abs(db) <= 5))))
})

test('offsetting each reference by half a hop does not trigger a tone change', () => {
  for (const ref of refs) {
    const raw = read(ref.key)
    const padded = new Float32Array(raw.length + HOP)
    padded.set(raw, HOP / 2)
    assert(analyze(padded, ref).every(r => r.magnitude === 0), ref.key)
  }
})

test('flat response reconstructs the input and known frequency balance is preserved', () => {
  const signal = Float32Array.from({ length: SR }, (_, i) =>
    0.1 * (Math.cos(2 * Math.PI * 370 * i / SR) + Math.cos(2 * Math.PI * 3280 * i / SR)))
  const synth = db => colour(signal, [{ magnitude: 1, path: [db] }], [0, signal.length])
  const neutral = synth(Array(14).fill(0))
  assert(neutral.every((v, i) => Math.abs(v - signal[i]) < 0.000002))
  const changed = synth(Array.from({ length: 14 }, (_, i) => i <= 4 ? -4 : 4))
  const power = f => Math.abs(changed.reduce((a, v, i) => a + v * Math.cos(2 * Math.PI * i * f / SR), 0))
  const ratio = 20 * Math.log10(power(3280) / power(370))
  assert(Math.abs(ratio - 8) < 0.1, ratio)
})

test('the 4 demos use bounded regions, reproducible scores and localized changes', () => {
  for (const [i, meta] of metadata.entries()) {
    const id = i + 1
    const en = read('demo/' + id), rhythm = read('demo/' + id + '-3'), personal = read('demo/' + id + '-4')
    const { scores } = compare(features(prepare(en)), refs, id)
    assert.deepEqual(scores, meta.scores)
    const profile = analyze(en, refs.find(ref => ref.key === scores[0].key))
    const cuts = [0, ...meta.regions.map(r => r.output[1])]
    assert.deepEqual(describeRegions(profile, cuts), meta.regions)
    assert.equal(cuts.at(-1), personal.length)
    const computed = colour(rhythm, profile, cuts)
    assert(computed.every((v, k) => Math.abs(personal[k] - v) < 0.00015))
    assert(computed.some((v, k) => Math.abs(rhythm[k] - v) > 0.005))
    for (const r of meta.regions) {
      assert(r.input[1] > r.input[0] && r.input[1] <= en.length)
      assert(r.output[1] > r.output[0] && r.output[1] <= rhythm.length)
      const {output, times} = sequence({en, 3: rhythm, 4: personal}, r)
      assert.equal(times.length, 3)
      assert(Math.abs(output[0]) < 1e-8 && Math.abs(output.at(-1)) < 1e-8)
      for (const time of times.slice(1)) {
        const pos = Math.round(time * SR)
        assert(output.subarray(pos - HOP, pos).every(x => x === 0))
      }
      assert(output.every(x => Number.isFinite(x) && Math.abs(x) < 1))
    }
  }
})
