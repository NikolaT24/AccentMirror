import { readFile, writeFile } from 'node:fs/promises'
import { readWav } from '../dist/wav.mjs'
import { features } from '../dist/speech.mjs'
import { catalogue, pack } from '../dist/reference.mjs'

const samples = await Promise.all(catalogue.map(async ({ key }) => {
  const wav = new Uint8Array(await readFile('dist/audio/' + key + '.wav'))
  return features(readWav(wav.buffer))
}))
const bytes = pack(samples)
await writeFile('dist/audio/references.bin', bytes)
console.log(samples.length, 'references indexed in', bytes.length, 'bytes')
