import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { followIntonation } from '../dist/intonation.mjs'
import { SR } from '../dist/speech.mjs'
import { readWav } from '../dist/wav.mjs'

function voice(hz, glide = 0) {
  let phase = 0
  return Float32Array.from({ length: SR }, (_, i) => {
    phase += (2 * Math.PI / SR) * (hz + glide * i / SR)
    return 0.6 * Math.sin(phase) + 0.1 * Math.sin(2 * phase)
  })
}
const group = { input: [0, SR], output: [0, SR], usable: true }

test('a change of register alone never calls for a pitch shift', () => {
  const steady = voice(120)
  const rising = voice(150, 70)
  for (const [en, bg] of [[steady, voice(210)], [rising, rising]]) {
    const { audio, applied } = followIntonation(en, bg, [group])
    assert.equal(applied, false)
    assert.deepEqual(audio, bg)
  }
})

test('retain original audio when timing or voicing is unreliable', () => {
  const en = voice(100, 80), bg = voice(155)
  let seed = 155
  const hiss = en.map(() => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32 - 0.5
  })
  const brief = en.map((s, i) => i < 700 ? s : 0)
  for (const silent of [hiss, brief, new Float32Array(SR)]) {
    for (const [input, original] of [[silent, bg], [en, silent]]) {
      const result = followIntonation(input, original, [group])
      assert.equal(result.applied, false)
      assert.deepEqual(result.audio, original)
    }
  }
  for (const regions of [null, [], [null], [{ ...group, usable: false }],
    [{ ...group, input: [-1, SR] }], [{ ...group, output: [0, SR + 1] }],
    [{ ...group, output: [130, 120] }], [{ ...group, input: [0.2, SR] }]]) {
    const result = followIntonation(en, bg, regions)
    assert.equal(result.applied, false)
    assert.deepEqual(result.audio, bg)
  }
})

test('pitch follows voiced material without changing the source or crossing cuts', () => {
  const en = voice(112, 90), bg = voice(185)
  const x = en.slice(), y = bg.slice()
  const regions = [
    { ...group, output: [2000, 13000] },
    { ...group, output: [13000, SR], usable: false },
  ]
  const { audio, applied } = followIntonation(en, bg, regions)
  assert.equal(applied, true)
  assert.deepEqual(en, x)
  assert.deepEqual(bg, y)
  assert.equal(audio.length, y.length)
  assert(audio.some((v, i) => Math.abs(v - y[i]) > 0.1))
  assert(audio.every(v => Number.isFinite(v) && Math.abs(v) <= 0.7))
  assert.deepEqual(audio.slice(0, 2000), y.slice(0, 2000))
  assert.deepEqual(audio.slice(13000), y.slice(13000))
  assert.deepEqual(followIntonation(en.map(v => v / 4), bg, regions).audio, audio)
})

test('a pause within a phrase stays silent', () => {
  const bg = voice(135)
  bg.fill(0, 7000, 16000)
  const { audio, applied } = followIntonation(voice(200, -55), bg, [group])
  assert(applied)
  assert(audio.slice(7500, 15500).every(x => x === 0))
})

test('all bundled Light phrase boundaries belong to their actual render', () => {
  const load = name => readFileSync('dist/audio/demo/' + name)
  const read = key => readWav(new Uint8Array(load(key + '.wav')).buffer)
  const timings = JSON.parse(load('light-regions.json'))
  const rhythm = JSON.parse(load('regions.json'))
  assert.equal(timings.length, 4)
  for (const [idx, groups] of timings.entries()) {
    const en = read(idx + 1), bg = read(idx + 1 + '-1')
    assert.deepEqual(groups.map(g => g.input), rhythm[idx].regions.map(g => g.input))
    let previous = 0
    for (const { input, output } of groups) {
      assert(input[0] >= 0 && input[1] > input[0] && input[1] <= en.length)
      assert.equal(output[0], previous)
      assert(output[1] > previous)
      previous = output[1]
    }
    assert.equal(previous, bg.length)
    assert(followIntonation(en, bg, groups).applied)
  }
})
