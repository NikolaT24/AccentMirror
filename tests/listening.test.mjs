import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync as file } from 'node:fs'
import { eligible, makeRounds, pairLevels, recordChoice, report, trialAudio } from '../dist/listening.mjs'
import { readWav } from '../dist/wav.mjs'
const data = JSON.parse(file('dist/audio/demo/regions.json'))
const clip = name => readWav(new Uint8Array(file('dist/audio/demo/' + name + '.wav')).buffer)
const power = x => x.reduce((s, v) => s + v * v, 0) / x.length

test('every usable phrase appears once, with balanced sides and a separate control', () => {
  for (const { regions } of data) {
    for (const random of [() => 0, () => 0.499, () => 0.501, () => 0.99999]) {
      const plan = makeRounds(regions, random)
      assert.equal(plan[0].index, -1)
      assert.notEqual(plan[0].a, plan[0].b)
      assert.equal(plan.filter(r => r.a === r.b).length, 1)
      const normal = plan.slice(1).filter(r => r.a !== r.b)
      assert.deepEqual(normal.map(r => r.index).sort(), regions.flatMap((r, i) =>
        r.usable && r.magnitude ? [i] : []))
      assert(Math.abs(normal.filter(r => r.a === 4).length * 2 - normal.length) <= 1)
    }
  }
  assert.deepEqual(makeRounds([{ usable: true, magnitude: 0 }, { usable: false, magnitude: 1 }]), [])
})

test('all demo comparisons match Bulgarian RMS and the catch pair is sample-identical', () => {
  for (const [i, { regions }] of data.entries()) {
    const id = i + 1
    const take = { regions, clips: { en: clip(id), 3: clip(id + '-3'), 4: clip(id + '-4') } }
    for (const round of makeRounds(regions, () => 0.37)) {
      const { en, a, b, all, starts } = trialAudio(take, round)
      assert.equal(a.length, b.length)
      assert(Math.abs(power(a) - power(b)) < 1e-8)
      if (round.a === round.b) assert.deepEqual(a, b)
      else assert.notDeepEqual(a, b)
      assert.equal(starts[0], 0)
      assert.deepEqual(all.subarray(0, en.length), en)
      assert.deepEqual(all.subarray(-b.length), b)
      assert(all.every(v => Number.isFinite(v) && Math.abs(v) <= 0.921))
    }
  }
  assert.throws(() => pairLevels(new Float32Array(2), new Float32Array(2)))
  assert.throws(() => pairLevels([1, 2], [1]))
})

test('answer decoding and exports separate sentence, phrases and control without identifying data', () => {
  const votes = [
    recordChoice({ index: -1, a: 3, b: 4 }, 'b'),
    recordChoice({ index: 0, a: 4, b: 3 }, 'b'),
    recordChoice({ index: 1, a: 3, b: 4 }, 'tie'),
    recordChoice({ index: 0, a: 4, b: 4 }, 'a'),
    recordChoice({ index: 2, a: 4, b: 3 }, 'neither'),
  ]
  votes[0].transcript = 'never export me'
  votes[0].audio = [0.1, 0.2]
  const result = report(1, false, true, votes)
  assert.equal(result.sentence, 'Personal')
  assert.deepEqual(result.phrases.map(s => s.count), [0, 1, 1, 1])
  assert.equal(result.trials[3].type, 'control')
  assert.doesNotMatch(JSON.stringify(result), /never export me|transcript|audio/)
  assert.throws(() => recordChoice({ index: 1, a: 3, b: 4 }, 'invalid'))
})

test('empty controls and phrases aligned to silence never enter the comparison', () => {
  const signal = Float32Array.of(0, 0, 0.1, 0.2)
  const regions = [[0, 2], [2, 4]].map(input => ({
    input, output: [0, 4], usable: true, magnitude: 1,
  }))
  const take = { clips: { en: signal, 3: signal, 4: signal }, regions }
  assert.deepEqual(eligible(take).map(r => r.usable), [false, true])
  assert.deepEqual(eligible({ clips: { en: signal }, regions }), [])
  assert.equal(regions[0].usable, true)
})
