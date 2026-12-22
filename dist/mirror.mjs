import { unpack } from './reference.mjs'
import { measure, colour, describeRegions } from './personal.mjs'
import {
  spectrum,
  prepare,
  features,
  compare,
  plan,
  stretchCode,
  finish,
  lines,
} from './speech.mjs'
import { readWav } from './wav.mjs'

export async function makeStudio(ort, load, report) {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.logLevel = 'error'
  async function create(name) {
    const path = 'engine/' + name + '.onnx'
    let graph
    if (name === 'speaker') graph = await load(path)
    else {
      const [a, b] = await Promise.all([load(path + '.part0'), load(path + '.part1')])
      graph = new Uint8Array(a.length + b.length)
      graph.set(a)
      graph.set(b, a.length)
    }
    return ort.InferenceSession.create(graph, { executionProviders: ['wasm'] })
  }
  report('Loading the voice model…')
  const [speaker, convert, decode] = await Promise.all(
    ['speaker', 'convert', 'decode'].map(create),
  )
  const tensor = (data, shape) => new ort.Tensor('float32', data, shape)
  const asSpec = (s) => tensor(s, [1, s.length / 513, 513])
  const embed = async (sample) => tensor((await speaker.run({ sample })).result.data, [1, 256, 1])
  const json = async (path) => JSON.parse(new TextDecoder().decode(await load(path)))
  const read = async (name) => readWav((await load('audio/' + name + '.wav')).slice().buffer)
  let references, timing, bgTiming
  async function getReference() {
    if (references) return references
    const [index, en, bg] = await Promise.all([
      load('audio/references.bin'), json('audio/timing.json'), json('audio/bg/timing.json'),
    ])
    timing = en
    bgTiming = bg
    references = unpack(index)
    return references
  }
  async function analyze(raw, id, clips) {
    const trim = {}
    const x = prepare(raw, trim),
      s = spectrum(x),
      input = features(x, s)
    const tgt = await embed(asSpec(s))
    let matched = null,
      scores = []
    if (id) {
      report('Matching the timing of your words…')
      const result = compare(input, await getReference(), id)
      scores = result.scores
      if (scores.length) matched = result.best
    }
    const profile = matched ? measure({
      samples: x, input, spec: s, match: matched, reference: await read(matched.key),
      line: lines[id - 1], times: timing[matched.key], offset: trim.offset, rawLength: raw.length,
    }) : []
    const suggested = profile.some((p) => p.usable) ? 4 : 3
    let plainCode, rhythm
    const cuts = []
    const regions = []
    const lightRegions = []
    const render = async (level) => {
      if (!Number.isInteger(level) || level < 0 || level > 4)
        throw Error('Choose a valid playback mode.')
      if (level === 4) {
        if (suggested !== 4) throw Error('Read the guided phrase to use Personal.')
        const base = await render(3)
        return colour(base, profile, cuts)
      }
      if (level === 3 && rhythm) return rhythm.slice()
      const source = level === 3 ? 0 : level
      const key = id + ['', 'a', 'b'][source]
      // Share one conversion within this take so both comparisons start
      // with identical speaker features, even if conversion is stochastic.
      let result = source === 0 ? plainCode : null
      if (!result) {
        const recording = clips ? clips[source] : await read('bg/' + key)
        if (!recording || recording.length < 1024 || recording.length > 22050 * 28)
          throw Error('Try a shorter sentence.')
        report('Transferring your voice to Bulgarian…')
        const sample = asSpec(spectrum(recording)),
          src = await embed(sample)
        result = (await convert.run({ sample, src, tgt })).result
        if (source === 0) plainCode = result
      }
      const frames = result.dims[2]
      const pieces =
        level === 0
          ? [{ duration: frames, from: 0, to: frames, gain: 1, pause: 0 }]
          : plan(input, frames, matched, lines[id - 1], timing?.[matched?.key], bgTiming?.[key])
      const data = level === 0 ? result.data : stretchCode(result.data, frames, pieces)
      const width = data.length / 192
      // Decode long utterances in overlapping windows to bound mobile memory.
      const audio = new Float32Array(width * 256)
      for (let pos = 0; pos < width; pos += 320) {
        const first = Math.max(0, pos - 14),
          last = Math.min(width, pos + 334)
        report('Synthesizing Bulgarian audio…', pos / width)
        const block = new Float32Array(192 * (last - first))
        for (let j = 0; j < 192; j++)
          block.set(data.subarray(j * width + first, j * width + last), j * (last - first))
        const y = (await decode.run({ code: tensor(block, [1, 192, last - first]) })).result.data
        const offset = (pos - first) * 256
        audio.set(y.subarray(offset, offset + 320 * 256), pos * 256)
      }
      if (level === 1 && matched) {
        // Light has its own word durations. Using the timing control's cuts
        // here would transfer pitch to the wrong syllables.
        const edges = []
        const light = finish(audio, pieces, edges)
        lightRegions.length = 0
        profile.forEach(({ input, usable }, i) => {
          lightRegions.push({ input, usable, output: edges.slice(i, i + 2) })
        })
        return light
      }
      if (level !== 3) return finish(audio, pieces)
      rhythm = finish(audio, pieces, cuts)
      if (profile.length) regions.push(...describeRegions(profile, cuts))
      return rhythm.slice()
    }
    return { suggested, scores, render, regions, lightRegions }
  }
  return { analyze }
}
