// A diagnostic for interpreting the bars, not a population accuracy test.
// Each test voice is absent from every reference prompt in its own trial.
import { readFileSync } from 'node:fs'
import { unpack } from '../dist/reference.mjs'
import { readWav } from '../dist/wav.mjs'
import { compare, features, prepare, spectrum } from '../dist/speech.mjs'

const read = file => readFileSync(new URL('../dist/audio/' + file, import.meta.url))
const bank = unpack(read('references.bin'))
function group(key) {
  if (key.startsWith('us/')) return 'US'
  if (key.startsWith('uk/') || key.startsWith('scot/')) return 'UK'
}

const tallies = ['US', 'UK'].map(region => ({
  region, higher: 0, tie: 0, lower: 0, withheld: 0,
}))
for (const voice of bank) {
  const own = group(voice.key)
  if (!own) continue
  const tally = tallies.find(t => t.region === own)
  const references = bank.filter(r => r.name !== voice.name)
  const x = prepare(readWav(new Uint8Array(read(voice.key + '.wav')).buffer))
  const { scores } = compare(features(x, spectrum(x)), references, voice.id)
  if (!scores.length) {
    tally.withheld++
    continue
  }
  // The app intentionally requires six references. Here one is missing
  // by design, so average only the remaining voices with the same rounding.
  function average(region) {
    const rows = scores.filter(row => group(row.key) === region)
    if (rows.length !== (region === 'US' ? 2 : 4) - Number(own === region))
      throw Error('Unexpected reference set for ' + voice.key)
    return Math.round(rows.reduce((sum, row) => sum + row.score, 0) / rows.length)
  }
  const gap = average(own) - average(own === 'US' ? 'UK' : 'US')
  tally[gap > 0 ? 'higher' : gap < 0 ? 'lower' : 'tie']++
}
console.log('Similarity to the region of the held-out synthetic voice, compared with the other region')
console.table(tallies)

// Keep the exploratory command useful even when a score is withheld.
// The published comparison, however, claims complete coverage.
if (process.argv.includes('--check')) {
  const section = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
    .split('### Can the higher bar identify an accent?')[1]?.split(/^##+ /m)[0]
  if (!section) throw Error('Missing regional comparison in README.md')
  const rows = section.split(/\r?\n/).filter(line => /^\|\s*(American|British)\s*\|/.test(line))
  if (rows.length !== tallies.length) throw Error('Expected two regional results in README.md')
  for (const { region, higher, tie, lower, withheld } of tallies) {
    const [label, expected] = region === 'US' ? ['American', 8] : ['British', 16]
    if (withheld || higher + tie + lower !== expected)
      throw Error('Incomplete held-out comparison for ' + label)
    const row = [label, higher, tie, lower].join('|')
    if (!rows.some(line => line.replace(/\s/g, '') === '|' + row + '|'))
      throw Error('Update the ' + label + ' row in README.md to match the table above')
  }
  const higher = tallies.reduce((sum, tally) => sum + tally.higher, 0)
  if (!section.includes('on ' + higher + ' of 24 readings.'))
    throw Error('Update the overall held-out result in README.md')
}
