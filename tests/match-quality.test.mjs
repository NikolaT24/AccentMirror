import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compare, features, HOP, prepare, spectrum, SR } from '../dist/speech.mjs'
import { unpack } from '../dist/reference.mjs'
import { readWav } from '../dist/wav.mjs'

const bank = unpack(readFileSync('dist/audio/references.bin'))
const read = (key) => readWav(new Uint8Array(readFileSync('dist/audio/' + key + '.wav')).buffer)
const speed = (x, rate) =>
  Float32Array.from({ length: Math.floor(x.length / rate) - 1 }, (_, i) => x[Math.round(i * rate)])
function join(a, b, gap = 0) {
  const result = new Float32Array(a.length + gap + b.length)
  result.set(a)
  result.set(b, a.length + gap)
  return result
}

function scored(raw, id, references) {
  const x = prepare(raw)
  return compare(features(x, spectrum(x)), references, id).scores.length > 0
}

// These are deterministic stress tests of the confidence gate on bundled
// audio. They do not measure intelligibility or real-world accent accuracy.
test('guided scores tolerate complete readings and screen out corrupted prompts', (t) => {
  let seed = 7331
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed / 2 ** 32 - 0.5) * Math.sqrt(12)
  }
  const missed = [],
    accepted = []
  for (const { id, key, sample, name } of bank) {
    const raw = read(key)
    const start = sample.start * HOP,
      duration = (sample.end - sample.start) * HOP
    const section = (a, b) => raw.slice(start + a * duration, start + b * duration)
    const first = section(0, 0.5),
      last = section(0.5, 1)
    const heldOut = bank.filter((r) => r.name !== name)
    const controls = {
      clean: raw,
      fast: speed(raw, 1.2),
      slow: speed(raw, 0.825),
      variable: join(speed(first, 1.18), speed(last, 0.825)),
      pause: join(first, last, 15000),
      noisy: raw.map((v) => v + 0.008 * noise()),
    }
    const otherVoices = {
      clean: raw,
      fast: speed(raw, 1.2),
      slow: speed(raw, 0.9),
      variable: join(speed(first, 1.2), speed(last, 0.8)),
      pause: join(first, last, 9000),
      longPause: join(first, last, SR),
      noisy: raw.map((v) => v + 0.004 * noise()),
    }
    for (const [label, x] of Object.entries(controls)) {
      assert(scored(x, id, bank), key + ' ' + label)
    }
    for (const [label, x] of Object.entries(otherVoices)) {
      if (!scored(x, id, heldOut)) missed.push(key + ' ' + label)
    }

    const span = section(0, 1)
    const pulse = (i) => 0.08 * (0.1 + Math.sin(i * 0.002) ** 2)
    const corrupted = {
      backwards: raw.slice().reverse(),
      front70: section(0, 0.7),
      tail70: section(0.3, 1),
      front80: section(0, 0.8),
      tail80: section(0.2, 1),
      middle70: section(0.15, 0.85),
      omit30: join(section(0, 0.35), section(0.65, 1)),
      omit20: join(section(0, 0.4), section(0.6, 1)),
      repeatFirst: join(first, first),
      repeatLast: join(last, last),
      swapped: join(last, first),
      silenced: join(section(0, 0.35), section(0.65, 1), Math.floor(span.length * 0.3)),
      tone: span.map((_, i) => pulse(i) * Math.sin(i * 0.22)),
      noise: span.map((_, i) => pulse(i) * noise()),
    }
    for (const [label, x] of Object.entries(corrupted)) {
      try {
        if (scored(x, id, bank)) accepted.push(key + ' ' + label)
      } catch (e) {
        // The shortest deletion can already fail the duration check.
        assert.match(e.message, /little short/)
      }
    }
  }
  for (let id = 1; id <= 4; id++) assert(scored(read('demo/' + id), id, bank))
  // The global score and duration checks alone missed eight held-out takes
  // with pauses and accepted 350 of the 504 corrupted inputs.
  t.diagnostic(`Missed ${missed.length}/472 complete takes and scored ${accepted.length}/504 corrupt takes.`)
  assert(missed.length === 0, missed.join(', '))
  assert(!accepted.some((s) => /backwards|tone|noise|swapped/.test(s)), accepted.join(', '))
  assert(accepted.length <= 16, accepted.join(', '))
})

// Exclude every reading by the test voice. A large pause can disrupt a
// complete match, while a clipped beginning can still have plausible timing.
test('distinguish pauses from missing speech on held-out voices', (t) => {
  const unexpected = [], changes = []
  let tooShort = 0
  for (const { id, key, sample, name } of bank) {
    const raw = read(key)
    const start = sample.start * HOP, duration = (sample.end - sample.start) * HOP
    const section = (a, b) => raw.slice(start + a * duration, start + b * duration)
    const refs = bank.filter(r => r.name !== name)
    const first = join(section(0, 0.35), section(0.35, 0.68), SR / 3)
    const paused = prepare(join(first, section(0.68, 1), SR / 3))
    const input = features(paused, spectrum(paused))
    const { best, scores } = compare(input, refs, id)
    assert(scores.length, key)
    // Timestamps after the second pause must still address the real sample.
    assert(best.map.at(-1) > input.end - 12, key)
    for (let i = 1; i < best.map.length; i++) assert(best.map[i] >= best.map[i - 1])
    const uneven = raw.map((v, i) => i > raw.length * 0.2 && i < raw.length * 0.4 ? v : v * 0.28)
    if (!scored(uneven, id, refs)) changes.push(key)
    for (const cut of [0.2, 0.25, 0.3, 0.35, 0.4]) {
      for (const [a, b] of [[cut, 1], [0, 1 - cut]]) {
        try {
          if (scored(section(a, b), id, refs)) unexpected.push([key, a, b])
        } catch (e) {
          assert.match(e.message, /little short/)
          tooShort++
        }
      }
    }
  }
  t.diagnostic('Matched all 36 double pauses. Missed ' + changes.length + '/36 abrupt level changes.')
  t.diagnostic('Scored ' + unexpected.length + '/360 cuts. ' + tooShort + ' were below minimum duration.')
  assert(changes.length <= 3, changes.join(', '))
  assert(unexpected.length <= 21, JSON.stringify(unexpected))
})

test('withhold scores when continuous noise dominates a guided reading', () => {
  const demo = read('demo/4')
  const rms = Math.sqrt(demo.reduce((sum, v) => sum + v * v, 0) / demo.length)
  let seed = 193
  const noise = demo.map(() => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed / 2 ** 32 - 0.5) * Math.sqrt(12) * rms
  })
  const mix = gain => demo.map((v, i) => v + gain * noise[i])
  assert(scored(mix(0.1), 4, bank))
  assert(!scored(mix(1), 4, bank))
})
