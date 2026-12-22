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
  assert(missed.length <= 8 && missed.every((s) => /pause$/i.test(s)), missed.join(', '))
  assert(!accepted.some((s) => /backwards|tone|noise|swapped/.test(s)), accepted.join(', '))
  assert(accepted.length <= 36, accepted.join(', '))
})
