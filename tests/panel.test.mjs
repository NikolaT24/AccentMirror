import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { plan } from '../scripts/panel/plan.mjs'
import { trialAudio } from '../dist/listening.mjs'
import { readWav, wav } from '../dist/wav.mjs'

test('panel balances positions, covers each prompt and separates the repeated control', () => {
  let seed = 12
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const placements = new Set(), controls = new Set()
  // Fixed draws also exercise the bounded fallback when shuffling never moves a trial.
  for (const draw of [() => 0, () => 0.99999, ...Array(128).fill(random)]) {
    const trials = plan(draw)
    const pairs = trials.filter(t => t.type === 'pair')
    const control = trials.find(t => t.type === 'control')
    assert.equal(trials.length, 5)
    assert.deepEqual(pairs.map(t => t.prompt).sort(), [1, 2, 3, 4])
    for (const t of pairs) assert.deepEqual([t.a, t.b].sort(), ['personal', 'rhythm'])
    const first = pairs.filter(t => t.a === 'personal').map(t => t.prompt).sort()
    assert.equal(first.length, 2)
    placements.add(first.join())
    assert.equal(control.a, control.b)
    assert(['personal', 'rhythm'].includes(control.a))
    assert([1, 2, 3, 4].includes(control.prompt))
    controls.add(control.a + control.prompt)
    assert(!trials.some((t, i) => t.prompt === trials[i - 1]?.prompt))
  }
  assert.equal(placements.size, 6)
  assert.equal(controls.size, 8)
})

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'accentmirror-panel-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function build(out, ...args) {
  const run = spawnSync(process.execPath, ['scripts/build-panel.mjs', '--out', out, ...args],
    { encoding: 'utf8' })
  if (run.error) throw run.error
  return run
}

function inspect(out, source) {
  const names = ['AccentMirror-Listen.html', 'AccentMirror-Results.html']
  assert.deepEqual(readdirSync(out).sort(), names)
  const [listen, results] = names.map(name => readFileSync(join(out, name), 'utf8'))
  const id = listen.match(/const studyId = '([^']+)'/)?.[1]
  assert.match(id, new RegExp('^' + source + '-[0-9a-f]{16}$'))
  for (const html of [listen, results]) {
    assert(html.includes("const studyId = '" + id + "'"))
    assert(html.includes("default-src 'none'") && html.includes("connect-src 'none'"))
    assert(!html.includes(out))
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    assert.equal(scripts.length, 1)
    new Function(scripts[0][1]) // Compile the actual offline script without running its UI.
  }
  assert(!/UklGR|const items = |[A-Za-z0-9+/]{1024}/.test(results), 'Results must contain no audio')
  const items = JSON.parse(listen.match(/^const items = (.+)$/m)[1])
  assert.equal(items.length, 4)
  const hash = createHash('sha256').update('panel-v1' + JSON.stringify(items)).digest('hex')
  assert.equal(id, source + '-' + hash.slice(0, 16))
  for (const item of items) {
    assert.deepEqual(Object.keys(item).sort(), ['en', 'personal', 'rhythm'])
    const [en, a, b] = [item.en, item.personal, item.rhythm].map(encoded =>
      readWav(new Uint8Array(Buffer.from(encoded, 'base64')).buffer))
    assert(en.length && a.length && a.length === b.length)
    assert(item.personal !== item.rhythm)
  }
  return { id, items }
}

test('repeated demo builds keep the same panel and use the exact labelled studio pairs', t => {
  const dir = temp(t)
  const out = join(dir, 'first'), other = join(dir, 'second')
  for (const path of [out, other]) {
    const run = build(path)
    assert.equal(run.status, 0, run.stderr)
  }
  const { id, items } = inspect(out, 'demo')
  assert.equal(id, inspect(other, 'demo').id)
  const metadata = JSON.parse(readFileSync('dist/audio/demo/regions.json'))
  for (const [i, item] of items.entries()) {
    const clip = suffix => readWav(new Uint8Array(
      readFileSync('dist/audio/demo/' + (i + 1) + suffix + '.wav')).buffer)
    const clips = { en: clip(''), 3: clip('-3'), 4: clip('-4') }
    const { en, a, b } = trialAudio({ clips, regions: metadata[i].regions }, { index: -1, a: 4, b: 3 })
    for (const [name, data] of Object.entries({ en, personal: a, rhythm: b }))
      assert(Buffer.from(wav(data)).equals(Buffer.from(item[name], 'base64')), name + ' mismatch')
  }
  assert.notEqual(build(out).status, 0)
  assert.equal(inspect(out, 'demo').id, id)
})

test('in-tree recordings are rejected before creating any panel', t => {
  const dir = temp(t)
  const run = build(dir, '--recordings', 'dist/audio/demo')
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /outside/)
  assert.deepEqual(readdirSync(dir), [])
})

if (process.env.ACCENTMIRROR_ENGINE === '1') {
  test('an incorrect first prompt stops the panel before any voice is exported', t => {
    const dir = temp(t), out = join(dir, 'rendered')
    copyFileSync('dist/audio/demo/2.wav', join(dir, '1.wav'))
    const run = build(out, '--recordings', dir)
    assert.notEqual(run.status, 0)
    assert.match(run.stderr, /Prompt 1 is not a confident match/)
    if (readdirSync(dir).includes('rendered')) assert.deepEqual(readdirSync(out), [])
  })

  test('private input path renders all four prompts using temporary synthetic fixtures', t => {
    const dir = temp(t), out = join(dir, 'rendered')
    for (let i = 1; i <= 4; i++)
      copyFileSync('dist/audio/demo/' + i + '.wav', join(dir, i + '.wav'))
    const run = build(out, '--recordings', dir)
    assert.equal(run.status, 0, run.stderr)
    inspect(out, 'voice')
  })
}
