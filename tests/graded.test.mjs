import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readWav } from '../dist/wav.mjs'
import { fixtureRegions, gradedFixture } from './graded.mjs'

const energy = x => x.reduce((s, v) => s + v * v, 0)
const doses = [.25, .5, .75, 1]

for (let id = 1; id <= 4; id++) {
  const clean = readWav(Uint8Array.from(readFileSync(new URL('../dist/audio/' + id + '.wav', import.meta.url))).buffer)
  for (const kind of ['all', 'vowel', 'consonant', 'control']) {
    test('prompt ' + id + ', ' + kind + ' edits preserve timing and energy', () => {
      assert.deepEqual(gradedFixture(id, 0, kind), clean)
      const regions = fixtureRegions(id, kind).sort((a, b) => a.start - b.start)
      assert.ok(regions.length)
      const prior = new Float64Array(regions.length)
      for (const dose of doses) {
        const y = gradedFixture(id, dose, kind)
        assert.equal(y.length, clean.length)
        assert.ok(y.every(v => Number.isFinite(v) && Math.abs(v) < 1))
        let cursor = 0
        for (const [j, { start, end, label }] of regions.entries()) {
          assert.ok(cursor <= start && end > start && end <= y.length)
          assert.deepEqual(y.subarray(cursor, start + 1), clean.subarray(cursor, start + 1))
          assert.equal(y[end - 1], clean[end - 1])
          const original = clean.subarray(start, end)
          const edited = y.subarray(start, end)
          assert.ok(Math.abs(energy(edited) / energy(original) - 1) < 1e-6, label)
          const delta = energy(edited.map((v, i) => v - original[i]))
          assert.ok(delta > prior[j], label + ' at ' + dose)
          prior[j] = delta
          cursor = end
        }
        assert.deepEqual(y.subarray(cursor), clean.subarray(cursor))
      }
    })
  }
}

test('invalid inputs are rejected', () => {
  assert.deepEqual(gradedFixture(1, Number.MIN_VALUE), gradedFixture(1, 0))
  for (const value of [-1, 1.5, '1', Infinity, NaN]) assert.throws(() => gradedFixture(1, value), RangeError)
  assert.throws(() => gradedFixture(5, 1), RangeError)
  assert.throws(() => gradedFixture(2, 1, 'other'), RangeError)
})
