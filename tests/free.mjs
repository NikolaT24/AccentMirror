import * as ort from '../dist/engine/ort.wasm.min.mjs'
import { makeStudio } from '../dist/mirror.mjs'
import { readWav, wav } from '../dist/wav.mjs'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
ort.env.wasm.wasmPaths = resolve('dist/engine') + '/'
const load = async (name) => new Uint8Array(readFileSync('dist/' + name))
const { clips } = JSON.parse(readFileSync(0, 'utf-8'))
const input = readWav(new Uint8Array(readFileSync(process.argv[2])).buffer)
const studio = await makeStudio(ort, load, console.log)
const session = await studio.analyze(
  input,
  0,
  clips.map((c) => readWav(new Uint8Array(Buffer.from(c, 'base64')).buffer)),
)
assert.equal(session.scores.length, 0)
const pcm = await session.render(1)
assert.ok(pcm.length > 22050 && pcm.some((v) => Math.abs(v) > 0.05))
assert(pcm.every(Number.isFinite))
console.log(
  'Free speech converted to',
  Math.round(pcm.length / 220.5) / 100,
  'seconds of simulated Bulgarian.',
)
if (process.env.AM_SYNTHETIC_TEST_OUTPUT) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(process.env.AM_SYNTHETIC_TEST_OUTPUT, new Uint8Array(wav(pcm)))
}
