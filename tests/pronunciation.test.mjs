import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync as file } from 'node:fs'
import { features, prepare, spectrum, compare } from '../dist/speech.mjs'
import { unpack } from '../dist/reference.mjs'
import { readWav } from '../dist/wav.mjs'
import { regionalScores } from '../dist/regions.mjs'
import { gradedFixture, swappedCentres } from './graded.mjs'

const bank = unpack(file('dist/audio/references.bin'))
const load = key => readWav(new Uint8Array(file('dist/audio/' + key + '.wav')).buffer)
const mean = a => a.reduce((s, v) => s + v, 0) / a.length
const prompts = [1, 2, 3, 4]

function evaluate(raw, id, references = bank) {
  const x = prepare(raw)
  const { scores } = compare(features(x, spectrum(x)), references, id)
  assert.equal(scores.length, references.length / 4)
  assert(scores.every((s, i) => !i || s.score <= scores[i - 1].score))
  return scores
}

function bars(raw, id) {
  const { us, uk } = regionalScores(evaluate(raw, id), id)
  return [us.score, uk.score]
}

test('pronunciation changes affect both groups at fixed timing and volume', t => {
  const trials = (strength, kind) =>
    prompts.flatMap(id => bars(gradedFixture(id, strength, kind), id))
  const clean = trials(0)
  const drop = readings => mean(clean) - mean(readings)
  const differences = [0.25, 0.5, 0.75, 1].map(s => drop(trials(s)))
  const control = drop(trials(1, 'control'))
  const vowels = drop(trials(1, 'vowel'))
  const consonants = drop(trials(1, 'consonant'))
  t.diagnostic('Mean drop by edit strength in percentage points ' + differences.join(', '))
  t.diagnostic('Vowels ' + vowels + ', consonants ' + consonants + ', control ' + control)
  assert(differences.every((d, i) => !i || d >= differences[i - 1]))
  assert(differences.at(-1) >= 1)
  assert(Math.min(vowels, consonants) > Math.abs(control))
  // The actual demo readings also change the delivery and speaking rate.
  const demos = prompts.flatMap(id => bars(load('demo/' + id), id))
  assert(demos.every((v, i) => v < clean[i]))
  t.diagnostic('Mean paired demo drop ' + drop(demos))
})

test('broad changes lower similarity for voices outside the reference bank', t => {
  const pooled = [[], [], []]
  for (const { key, name, id } of bank) {
    if (!/^(us|uk|scot)\//.test(key)) continue
    const refs = bank.filter(r => r.name !== name)
    const result = [0, .5, 1].map((strength, i) => {
      const raw = swappedCentres(key, strength)
      assert(raw.every(v => Number.isFinite(v) && Math.abs(v) < 1))
      const scores = evaluate(raw, id, refs)
      // The public bars require all six speakers. Only this diagnostic
      // uses the reduced groups after removing every clip by one voice.
      const values = [/^us\//, /^(uk|scot)\//].map(re =>
        Math.round(mean(scores.filter(s => re.test(s.key)).map(s => s.score))))
      pooled[i].push(...values)
      return values
    })
    for (let j = 0; j < 2; j++) {
      assert(result[0][j] > result[1][j] && result[1][j] > result[2][j], key)
    }
  }
  assert.equal(pooled[0].length, 48)
  t.diagnostic('Held-out means at zero, half and full edit strength ' +
    pooled.map(a => mean(a).toFixed(2)).join(', '))
})

test('low-level broadband noise has limited impact on the two percentages', t => {
  let seed = 235
  const uniform = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (const db of [30, 20]) {
    const changes = []
    for (const { key, id } of bank) {
      const raw = load(key)
      const peak = Math.sqrt(3 * mean(raw.map(v => v * v))) * 10 ** (-db / 20)
      const noisy = raw.map(v => v + peak * (2 * uniform() - 1))
      const base = bars(raw, id), result = bars(noisy, id)
      changes.push(...base.map((v, i) => Math.abs(v - result[i])))
    }
    t.diagnostic(db + ' dB mean absolute change ' + mean(changes).toFixed(2) +
      ' points, worst ' + Math.max(...changes))
    assert(mean(changes) < (db === 30 ? 1 : 2))
    assert(Math.max(...changes) < 10)
  }
})
