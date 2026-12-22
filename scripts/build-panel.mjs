// Create two independent, offline HTML exports. Run this from the project root.
import { readFile, mkdir, writeFile, realpath, readdir, unlink } from 'node:fs/promises'
import { resolve, relative, join, isAbsolute, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { readWav, wav } from '../dist/wav.mjs'
import { trialAudio } from '../dist/listening.mjs'

const args = process.argv.slice(2)
function option(name) {
  const pos = args.indexOf(name)
  if (pos < 0) return null
  const value = args[pos + 1]
  if (!value || value.startsWith('--')) throw Error('Provide a directory after ' + name)
  args.splice(pos, 2)
  return resolve(value)
}
const destination = option('--out')
const input = option('--recordings')
if (!destination || args.length) throw Error('Usage: node scripts/build-panel.mjs --out FOLDER [--recordings PRIVATE_FOLDER]')
function outside(path) {
  const rel = relative(process.cwd(), path)
  return isAbsolute(rel) || rel.startsWith('..' + sep) || rel === '..'
}
const recordings = input && await realpath(input)
if (!outside(destination) || (recordings && !outside(recordings)))
  throw Error('Keep study exports and recordings outside the source checkout.')
await mkdir(destination, { recursive: true, mode: 0o700 })
const out = await realpath(destination)
if (!outside(out)) throw Error('Choose a directory outside the source checkout.')
const filename = name => 'AccentMirror-' + name + '.html'
const existing = await readdir(out)
if (['Listen', 'Results'].some(name => existing.includes(filename(name))))
  throw Error('Study files already exist. Choose a new directory for the two exports.')

const text = path => readFile(path, 'utf8')
const fixture = JSON.parse(await text('dist/audio/demo/regions.json'))
const load = async path => new Uint8Array(await readFile(path))
async function read(path) {
  const bytes = await load(path)
  return readWav(bytes.buffer)
}
async function demo(id) {
  const clip = suffix => read('dist/audio/demo/' + id + suffix + '.wav')
  return {
    clips: { en: await clip(''), 3: await clip('-3'), 4: await clip('-4') },
    regions: fixture[id - 1].regions,
  }
}
let studio
async function render(id) {
  if (!studio) {
    const ort = await import('../dist/engine/ort.wasm.min.mjs')
    const { makeStudio } = await import('../dist/mirror.mjs')
    ort.env.wasm.wasmPaths = resolve('dist/engine') + sep
    studio = await makeStudio(ort, name => load('dist/' + name), () => {})
  }
  const path = await realpath(join(recordings, id + '.wav'))
  if (!outside(path)) throw Error('Keep recordings outside the source checkout.')
  const en = await read(path)
  const session = await studio.analyze(en, id)
  if (session.suggested !== 4)
    throw Error('Prompt ' + id + ' is not a confident match. Record that sentence again.')
  const base = await session.render(3)
  const personal = await session.render(4)
  return { clips: { en, 3: base, 4: personal }, regions: session.regions }
}

const items = []
const encode = samples => Buffer.from(wav(samples)).toString('base64')
for (const id of [1, 2, 3, 4]) {
  const take = recordings ? await render(id) : await demo(id)
  const { en, a, b } = trialAudio(take, { index: -1, a: 4, b: 3 })
  const item = { en: encode(en), personal: encode(a), rhythm: encode(b) }
  if (item.personal === item.rhythm) throw Error('No measurable contrast in prompt ' + id)
  items.push(item)
}
// Fingerprint the exact stimuli. Independent renderings must not be pooled.
const source = recordings ? 'voice' : 'demo'
const studyId = source + '-' + createHash('sha256').update('panel-v1' + JSON.stringify(items)).digest('hex').slice(0, 16)
const css = await text('scripts/panel/style.css')
const logo = await text('dist/logo.svg')
const credits = await text('dist/credits/openvoice.txt')
const language = await text('scripts/panel/language.js')
async function page(name, title, body, js) {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src data: blob:; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>AccentMirror · ${title}</title><style>${css}</style></head>
<body><main><header><div class="brand">${logo}AccentMirror</div>
<button id="lang" lang="bg">Български</button></header>
${body}
<footer><span id="local"></span><code>${studyId}</code></footer>
<noscript>Open this file in a browser with JavaScript enabled.</noscript>
</main><script>
'use strict'
const studyId = '${studyId}'
${language}
${js}
</script></body></html>`
  return writeFile(join(out, filename(name)), html, { flag: 'wx', mode: 0o600 })
}
const inlineModule = async path => (await text(path)).replace(/^export /gm, '')
const player = await text('scripts/panel/listen.js')
const view = await text('scripts/panel/listen.html')
const details = '<details><summary id="credits"></summary><p>OpenVoice V2 · Piper Dimitar' +
  (recordings ? '' : ' · Piper LJ Speech') + '</p><pre>' + credits + '</pre></details>'
const stats = await inlineModule('dist/study-stats.mjs')
const analysis = await text('scripts/panel/analyze.js')
const dashboard = await text('scripts/panel/analyze.html')
await page('Results', 'Results', dashboard, stats + '\n' + analysis)
try {
  await page('Listen', 'Listen', view + details,
    'const items = ' + JSON.stringify(items) + '\n' + await inlineModule('scripts/panel/plan.mjs') + '\n' + player)
} catch (error) {
  await unlink(join(out, filename('Results')))
  throw error
}
console.log(studyId, 'Both exports created. The Listen file contains the voices. Keep the Results file for analysis.')
