// Refresh metadata only. After timing, alignment or synthesis changes, rebuild
// the paired audio first with node tests/engine.mjs --demos.
import { prepare, features, compare, lines, spectrum } from '../dist/speech.mjs'
import { readWav } from '../dist/wav.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { measure, describeRegions } from '../dist/personal.mjs'
import { unpack } from '../dist/reference.mjs'
const read = path => readFileSync('dist/audio/' + path)
const load = id => readWav(new Uint8Array(read(id + '.wav')).buffer)
const reference = unpack(read('references.bin'))
const timing = JSON.parse(read('timing.json'))
const meta = JSON.parse(read('demo/regions.json'))
for (const [i, line] of lines.entries()) {
  const raw = load('demo/' + (i + 1)), trim = {}
  const x = prepare(raw, trim), spec = spectrum(x), input = features(x, spec)
  const { best, scores } = compare(input, reference, i + 1)
  if (!scores.length) throw Error('Unmatched demo ' + (i + 1))
  const profile = measure({ samples: x, input, spec, match: best, reference: load(best.key),
    line, times: timing[best.key], offset: trim.offset, rawLength: raw.length })
  const cuts = [0, ...meta[i].regions.map(r => r.output[1])]
  meta[i] = { regions: describeRegions(profile, cuts), scores, suggested: 4 }
}
writeFileSync('dist/audio/demo/regions.json', JSON.stringify(meta) + '\n')
writeFileSync('dist/audio/demo/scores.json', JSON.stringify(meta.map(m => m.scores)))
