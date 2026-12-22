import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  SR,
  HOP,
  align,
  prepare,
  features,
  spectrum,
  compare,
  plan,
  stretchCode,
  finish,
  voices,
  lines,
} from '../dist/speech.mjs'
import { readWav, wav } from '../dist/wav.mjs'
const read = (id) => readWav(new Uint8Array(readFileSync('dist/audio/' + id + '.wav')).buffer)
const json = (path) => JSON.parse(readFileSync('dist/audio/' + path + '.json'))
const candidates = lines.flatMap((_, i) =>
  voices.map(([prefix, name]) => ({
    name,
    id: i + 1,
    key: prefix + (i + 1),
    sample: features(read(prefix + (i + 1))),
  })),
)
test('PCM16 mono WAV round-trip and malformed file rejection', () => {
  const x = read('demo/1')
  const back = readWav(wav(x))
  assert.equal(back.length, x.length)
  assert(x.every((v, i) => Math.abs(v - back[i]) < 0.00006))
  assert.throws(() => readWav(new ArrayBuffer(44)))
})
test('voice activity excludes invalid, clipped, silent, short, steady and long clips', () => {
  for (const x of [
    new Float32Array(SR),
    new Float32Array(SR).fill(NaN),
    new Float32Array(SR).map((_, i) => (i % 2 ? 1 : -1)),
    read('1').subarray(0, SR / 4),
    new Float32Array(16 * SR),
    new Float32Array(SR).map((_, i) => 0.12 * Math.sin((440 * i * 2 * Math.PI) / SR)),
  ])
    assert.throws(() => prepare(x))
})
test('STFT scaling agrees with the magnitude of an on-bin sinusoid', () => {
  const s = spectrum(new Float32Array(SR).map((_, i) => Math.sin((2 * Math.PI * 20 * i) / 1024)))
  assert.equal(s.length, Math.floor(SR / 256) * 513)
  assert(Math.abs(s[513 * 2 + 20] - 256) < 0.001)
})
test('identical samples score 100 and consistently beat competing prompts', () => {
  for (const { id, key } of candidates) {
    const sample = features(prepare(read(key)))
    const { scores } = compare(sample, candidates, id)
    assert.equal(scores[0]?.key, key)
    assert.equal(scores[0].score, 100)
    assert(scores.every((s) => s.score >= 0 && s.score <= 100))
  }
})
test('no percentages for mismatched guided prompts', () => {
  for (let id = 1; id <= 4; id++) {
    const sample = features(prepare(read('demo/' + id)))
    for (let other = 1; other <= 4; other++)
      if (id !== other) assert.deepEqual(compare(sample, candidates, other).scores, [])
  }
})
test('English events correspond to valid Bulgarian phrase groups at every strength', () => {
  const en = json('timing'),
    bg = json('bg/timing')
  for (const [i, l] of lines.entries()) {
    const id = i + 1
    assert.equal(l.enCuts.at(-1), l.en.split(' ').length)
    assert.equal(l.bgCuts.at(-1), l.bg.split(' ').length)
    const input = features(prepare(read('demo/' + id)))
    const { best, scores } = compare(input, candidates, id)
    assert.deepEqual(scores, json('demo/scores')[i])
    assert.equal(scores.length, 9)
    for (const level of [0, 1, 2, 3]) {
      const key = id + ['', 'a', 'b', ''][level]
      const frames = Math.floor(read('bg/' + key).length / 256)
      const p = plan(input, frames, best, l, en[best.key], bg[key])
      assert(
        p.every(
          (v) => Number.isFinite(v.duration) && v.duration > 0 && v.to > v.from && v.gain > 0,
        ),
      )
      assert.equal(p.at(-1).to, frames)
      const y = read('demo/' + id + '-' + level)
      assert(y.length > SR && y.length < SR * 8 && y.some((v) => Math.abs(v) > 0.1))
    }
  }
})
test('all 36 reference readings preserve phrase duration and emphasis on self-comparison', () => {
  const en = json('timing')
  const bg = json('bg/timing')
  for (const { id, key, sample } of candidates) {
    const input = features(prepare(read(key)))
    const match = align(input, sample)
    const frames = Math.floor(read('bg/' + id).length / HOP)
    const groups = plan(input, frames, match, lines[id - 1], en[key], bg[id])
    for (const group of groups) {
      assert.equal(group.duration, group.to - group.from, key)
      assert.equal(group.pause, 0, key)
      assert(Math.abs(group.gain - 1) < 0.00001, key)
    }
  }
})

test('inserting silence does not lengthen or soften speech in unrelated free-speech groups', () => {
  const speech = Float32Array.from({ length: 252 }, (_, i) => 0.1 + (i % 7) * 0.04)
  const separated = new Float32Array(332)
  separated.set(speech.subarray(0, 84))
  separated.set(speech.subarray(84), 164)
  const timing = (levels) => plan({ levels, start: 0, end: levels.length }, 252, null)
  const uninterrupted = timing(speech)
  const withPause = timing(separated)
  assert.deepEqual(withPause.map((p) => p.pause), [0, 75, 0, 0, 0, 0])
  assert.deepEqual(withPause.map((p) => ({ ...p, pause: 0 })), uninterrupted)
  const wav = finish(new Float32Array(252 * HOP).fill(0.1), withPause)
  assert.equal(wav.length, (252 + 75) * HOP)
  assert(wav.every(Number.isFinite))
})

test('guided alignment transfers an extra pause once, even if it straddles the cut', () => {
  const levels = new Float32Array(220).fill(0.1)
  levels.fill(0, 80, 140)
  const ref = {
    start: 0,
    end: 160,
    levels: new Float32Array(160).fill(0.1),
    frames: Array.from({ length: 80 }, (_, i) => ({ t: i * 2 })),
  }
  const cuts = [0, 1, 2]
  const times = cuts.map((i) => (i * 80 * HOP) / SR)
  for (const middle of [80, 98, 120, 140]) {
    const map = Float32Array.from(ref.frames, ({ t }) => (t >= 80 ? t + 60 : t))
    map[40] = middle
    const pieces = plan(
      { levels, start: 0, end: 220 }, 160, { ref, map },
      { enCuts: cuts, bgCuts: cuts }, times, times,
    )
    assert.deepEqual(pieces.map((p) => p.duration), [80, 80])
    assert.deepEqual(pieces.map((p) => p.gain), [1, 1])
    assert.deepEqual(pieces.map((p) => p.pause), [55, 0])
  }
})

test('timing variations transfer a pause without generating a continuous sustained vowel', () => {
  const x = read('2')
  const padded = new Float32Array(x.length + SR / 2)
  padded.set(x.slice(0, SR))
  padded.set(x.slice(SR), SR * 1.5)
  const p = plan(features(prepare(padded)), 260, null)
  const samples = stretchCode(new Float32Array(192 * 260).fill(0.1), 260, p)
  const y = finish(new Float32Array((samples.length / 192) * 256).fill(0.1), p)
  assert(y.length > (samples.length / 192) * 256 + SR * 0.3)
  assert(y.every(Number.isFinite))
  assert.throws(() => finish(new Float32Array(256), p))
})
test('worklet manual stop, exact 15-second cap and single flush for three input rates', async () => {
  for (const rate of [22050, 44100, 48000]) {
    let Recorder
    globalThis.sampleRate = rate
    globalThis.AudioWorkletProcessor = class {
      port = { postMessage: (s) => this.chunks.push(s) }
      chunks = []
    }
    globalThis.registerProcessor = (_, c) => (Recorder = c)
    await import('../dist/capture.mjs?rate=' + rate)
    const x = new Float32Array(128).fill(0.25)
    for (const auto of [true, false]) {
      const recorder = new Recorder()
      for (let i = 0; i < Math.ceil((auto ? rate * 16 : 1024) / 128); i++) recorder.process([[x]])
      recorder.port.onmessage()
      recorder.port.onmessage()
      assert.equal(recorder.chunks.length, 1)
      assert.equal(recorder.chunks[0].length, auto ? rate * 15 : 1024)
      assert(recorder.chunks[0].every((v) => v === 0.25))
    }
  }
})
