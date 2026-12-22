import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SR, HOP, compare, features, prepare, spectrum, unpad } from '../dist/speech.mjs'
import { unpack } from '../dist/reference.mjs'
import { readWav } from '../dist/wav.mjs'

const refs = unpack(readFileSync('dist/audio/references.bin'))
const read = key => readWav(new Uint8Array(readFileSync('dist/audio/' + key + '.wav')).buffer)

function analyze(raw, id) {
  const trim = {}
  const samples = prepare(raw, trim)
  const input = features(samples, spectrum(samples))
  const { scores, best } = compare(input, refs, id)
  return { offset: trim.offset, scores, map: best.map }
}

test('a half-hop of silence and lower gain preserve all nine scores on every reference', () => {
  // Australia B, prompt 3 previously fell from 100% to 93% with a 128-sample offset.
  for (const { key, id } of refs) {
    const raw = read(key)
    const base = analyze(raw, id)
    assert.equal(base.scores[0]?.key, key)
    assert.equal(base.scores[0].score, 100)
    const padded = new Float32Array(raw.length + HOP)
    padded.set(raw.map(v => 0.41 * v), HOP / 2)
    const shifted = analyze(padded, id)
    assert.deepEqual(shifted.scores, base.scores, key)
    assert.deepEqual(shifted.map, base.map, key)
    assert.equal(shifted.offset, base.offset + HOP / 2, key)
  }
})

test('unequal edge padding shifts only the raw coordinates of a non-reference take', () => {
  const raw = read('demo/1')
  const base = analyze(raw, 1)
  for (const lead of [1, 13, HOP - 1, HOP + 2, SR + 123]) {
    // The view begins within its backing buffer, as it may in an audio editor.
    const padded = new Float32Array(raw.length + lead + 900).subarray(73)
    padded.set(raw, lead)
    assert.deepEqual(analyze(padded, 1), { ...base, offset: base.offset + lead })
  }
})

test('edge trimming preserves room tone and interior pauses and respects the raw duration cap', () => {
  const clip = Float32Array.of(0, -0, 0.00001, 0.12, 0, 0, -0.02, 0.00001, 0)
  assert.deepEqual(unpad(clip), clip.slice(2, -1))
  const long = new Float32Array(SR * 16)
  long.set(read('1'), SR)
  assert.throws(() => prepare(long), /15 seconds/)
})
