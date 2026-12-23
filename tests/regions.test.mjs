import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { regionalScores } from '../dist/regions.mjs'

const demos = JSON.parse(readFileSync('dist/audio/demo/scores.json'))
const rows = ['us/a', 'us/b', 'uk/a', 'uk/b', 'scot/a', 'scot/b'].map((voice, i) => ({
  key: voice + '/1', score: 80 + i, sound: 90 + i, rhythm: 50 + 2 * i,
}))

test('independent means include Scotland and exclude the LJ and Australian readings', () => {
  const others = ['1', 'au/a/1', 'au/b/1'].map(key => ({ key, score: 0, sound: 0, rhythm: 0 }))
  assert.deepEqual(regionalScores([...others, ...rows].reverse(), 1), {
    us: { score: 81, sound: 91, rhythm: 51 },
    uk: { score: 84, sound: 94, rhythm: 57 },
  })
  for (const n of [0, 100]) {
    const scores = regionalScores(rows.map(r => ({ ...r, score: n })), 1)
    assert.equal(scores.us.score, n)
    assert.equal(scores.uk.score, n)
  }
})

test('incomplete comparisons, free speech and invalid percentages have no bars', () => {
  assert.equal(regionalScores(rows, 0), null)
  for (const input of [[], null, rows.slice(1), [...rows, rows[1]], [...rows, { key: 'us/a/2' }]])
    assert.equal(regionalScores(input, 1), null)
  for (const value of [Infinity, NaN, -1, 101, undefined, '80']) {
    for (const field of ['score', 'sound', 'rhythm'])
      assert.equal(regionalScores([{ ...rows[0], [field]: value }, ...rows.slice(1)], 1), null)
  }
})

test('all guided demos expose whole percentages for both groups', () => {
  assert.equal(demos.length, 4)
  for (const [i, scores] of demos.entries()) {
    const pair = regionalScores(scores, i + 1)
    for (const group of [pair.us, pair.uk])
      for (const field of ['score', 'sound', 'rhythm'])
        assert(Number.isInteger(group[field]) && group[field] > 0 && group[field] <= 100)
    assert.equal(regionalScores(scores, (i + 1) % 4 + 1), null)
  }
})
