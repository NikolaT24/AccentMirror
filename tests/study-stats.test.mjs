import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../dist/study-stats.mjs'

const study = 'demo-c86b2fea4330f5a1'
function report(id, preferences = 'pppp', control = 'tie') {
  const vote = { p: 'personal', r: 'rhythm', t: 'tie', n: 'neither' }
  const pairs = [...preferences].map((choice, i) => {
    const a = i % 2 ? 'rhythm' : 'personal'
    const b = i % 2 ? 'personal' : 'rhythm'
    const selected = vote[choice]
    return { prompt: i + 1, type: 'pair', a, b,
      vote: selected === a ? 'a' : selected === b ? 'b' : selected }
  })
  return {
    format: 'AccentMirror panel v1', studyId: study, session: id.toString(16).padStart(32, '0'),
    language: 'bg', eligible: true, blind: true,
    trials: [pairs[3], pairs[1],
      { prompt: 3, type: 'control', a: 'personal', b: 'personal', vote: control },
      pairs[0], pairs[2]],
  }
}

function panel(n, wins) {
  return Array.from({ length: n }, (_, i) => report(i, i < wins ? 'pppp' : 'rrrr'))
}

function close(actual, expected) {
  assert(Math.abs(actual - expected) < 1e-12, [actual, expected].join(' vs '))
}

test('empty data and tied listeners have no estimate or p-value', () => {
  for (const files of [[], [report(1, 'tttt'), report(2, 'nnnn'), report(3, 'pprr')]]) {
    const result = analyze(files, study)
    assert.equal(result.accepted, files.length)
    for (const row of [result.overall, result.sensitivity]) {
      assert.equal(row.tied, files.length)
      assert.equal(row.decisive, 0)
      for (const key of ['share', 'interval', 'pValue']) assert.equal(row[key], null)
    }
  }
})

test('one listener contributes at most one sign even when all four preferences agree', () => {
  const { overall } = analyze([report(1)], study)
  assert.equal(overall.personal, 1)
  assert.equal(overall.decisive, 1)
  assert.equal(overall.share, 1)
  assert.equal(overall.pValue, 1)
  close(overall.interval[0], 0.20654931437723745)
  assert.equal(overall.interval[1], 1)
  assert.equal(overall.votes.personal, 4)
})

test('listener wins use net preferences, retaining nonchoices and separating controls', () => {
  const files = [report(1, 'pppr', 'a'), report(2, 'prtn', 'b'),
    report(3, 'rttn', 'tie'), report(4, 'tnpt', 'neither')]
  const { overall, sensitivity, controls } = analyze(files, study)
  assert.deepEqual(controls, { a: 1, b: 1, tie: 1, neither: 1 })
  assert.equal(overall.personal, 2)
  assert.equal(overall.rhythm, 1)
  assert.equal(overall.tied, 1)
  assert.equal(overall.share, 2 / 3)
  assert.deepEqual(overall.votes, { personal: 5, rhythm: 3, tie: 5, neither: 3 })
  assert.deepEqual(overall.prompts[0], { prompt: 1, personal: 2, rhythm: 1, tie: 1, neither: 0 })
  assert.equal(sensitivity.listeners, 1)
  assert.equal(sensitivity.rhythm, 1)
  assert.equal(sensitivity.share, 0)
  assert.equal(sensitivity.interval[0], 0)
  assert.equal(analyze([report(1, 'pppp', 'a')], study).sensitivity.share, null)
})

test('exact symmetric sign probabilities and Wilson limits on known panels', () => {
  const stats = (n, wins) => analyze(panel(n, wins), study).overall
  const balanced = stats(10, 5)
  assert.equal(balanced.pValue, 1)
  close(balanced.interval[0], 0.236593090512564)
  close(balanced.interval[1], 0.763406909487436)
  const skew = stats(10, 9), reverse = stats(10, 1)
  close(skew.pValue, 22 / 1024)
  close(skew.interval[0], 0.5958499732047615)
  close(skew.interval[1], 0.982123786904927)
  close(reverse.pValue, skew.pValue)
  close(reverse.interval[0], 1 - skew.interval[1])
  close(reverse.interval[1], 1 - skew.interval[0])
  close(stats(9, 7).pValue, 2 * (1 + 9 + 36) / 512)
  close(stats(6, 6).pValue, 1 / 32)
  assert.equal(stats(11, 6).pValue, 1)
  assert.equal(stats(2000, 1000).pValue, 1)
  const large = stats(2000, 1050)
  assert(large.pValue > 0.02 && large.pValue < 0.04)
})

test('duplicates collapse and all copies of conflicting sessions are excluded in any order', () => {
  const exact = report(1)
  const reordered = JSON.parse(JSON.stringify(exact))
  reordered.trials = reordered.trials.map(t => Object.fromEntries(Object.entries(t).reverse()))
  const files = [exact, reordered, report(2), report(2), report(2, 'rrrr'), report(3, 'tnpr')]
  const result = analyze(files, study)
  assert.deepEqual(analyze(files.reverse(), study), result)
  assert.equal(result.accepted, 2)
  assert.equal(result.duplicates, 1)
  assert.equal(result.conflicts, 3)
  assert.equal(result.rejected, 4)
  assert.equal(result.overall.personal, 1)
  assert.equal(result.overall.tied, 1)
  const swapped = report(1)
  swapped.trials.reverse()
  assert.equal(analyze([exact, swapped], study).accepted, 0)
  assert(!JSON.stringify(result).includes(exact.session))
})

test('reject mixed studies, unblinded reports, malformed trials and extra data', () => {
  const base = report(1)
  const files = [base, { ...base, eligible: false }, { ...base, blind: false },
    { ...base, studyId: 'voice-640c4b0dceba6722' }, null, [], {}, 0, 'not JSON', { ...base, language: 'es' },
    { ...base, session: '123' }, { ...base, session: 'F'.repeat(32) }, { ...base, email: 'redacted' },
    { ...base, eligible: 1 }, { ...base, trials: base.trials.slice(1) }]
  for (const patch of [{ prompt: 1 }, { prompt: 5 }, { prompt: '4' }, { vote: 'personal' },
    { type: 'control' }, { a: 'personal' }, { a: 'personal', b: 'rhythm' },
    { type: 'other' }, { extra: 'text' }]) {
    const file = report(2)
    Object.assign(file.trials[0], patch)
    files.push(file)
  }
  const badControl = report(3)
  badControl.trials[2].b = 'rhythm'
  files.push(badControl)
  const result = analyze(files, study)
  assert.equal(result.accepted, 1)
  assert.equal(result.rejected, files.length - 1)
  assert.deepEqual(result.exclusions, {
    malformed: files.length - 4, otherStudy: 1, ineligible: 1, unblinded: 1,
    conflicts: 0, duplicates: 0,
  })
  assert.throws(() => analyze([], '  '), TypeError)
  assert.throws(() => analyze({}, study), TypeError)
})

test('a matching voice study with a Rhythm control and English UI is eligible', () => {
  const studyId = 'voice-640c4b0dceba6722'
  const voice = { ...report(1), studyId, language: 'en' }
  voice.trials[2].a = voice.trials[2].b = 'rhythm'
  const result = analyze([report(1), voice], studyId)
  assert.equal(result.accepted, 1)
  assert.equal(result.exclusions.otherStudy, 1)
  assert.equal(result.sensitivity.personal, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})
