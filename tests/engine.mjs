import * as ort from '../dist/engine/ort.wasm.min.mjs'
import { makeStudio } from '../dist/mirror.mjs'
import { readWav, wav } from '../dist/wav.mjs'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
ort.env.wasm.wasmPaths = resolve('dist/engine') + '/'
const load = async (name) => new Uint8Array(await fs.readFile('dist/' + name))
const studio = await makeStudio(ort, load, (msg) => console.log(msg))
const metadata = []
const lightMetadata = []
for (const id of [1, 2, 3, 4]) {
  const x = readWav((await load('audio/demo/' + id + '.wav')).buffer)
  const { suggested, scores, render, regions, lightRegions } = await studio.analyze(x, id)
  console.log({ id, suggested, best: scores[0] })
  assert.equal(suggested, 4)
  let personal
  for (const level of process.argv.includes('--demos') ? [4, 3, 0, 1, 2] : [suggested, 3]) {
    console.time('render')
    const y = await render(level)
    console.timeEnd('render')
    assert(y.length > 22050 && y.length < 220500)
    assert(y.every((v) => Number.isFinite(v) && Math.abs(v) <= 1))
    assert(y.some((v) => Math.abs(v) > 0.1))
    if (level === 4) personal = y
    if (level === 1) {
      assert.equal(lightRegions.at(-1).output[1], y.length)
      lightMetadata.push(lightRegions)
    }
    if (level === 3) {
      assert.equal(y.length, personal.length)
      assert.equal(regions.at(-1).output[1], y.length)
      assert(y.some((v, k) => Math.abs(v - personal[k]) > 0.001))
      assert.deepEqual(await render(3), y)
      metadata.push({ regions, scores, suggested })
    }
    if (process.argv.includes('--demos'))
      await fs.writeFile('dist/audio/demo/' + id + '-' + level + '.wav', new Uint8Array(wav(y)))
  }
}
if (process.argv.includes('--demos')) {
  await fs.writeFile('dist/audio/demo/regions.json', JSON.stringify(metadata) + '\n')
  await fs.writeFile('dist/audio/demo/light-regions.json', JSON.stringify(lightMetadata) + '\n')
}
