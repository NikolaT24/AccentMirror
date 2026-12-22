import { makeStudio } from './mirror.mjs'
import { readWav, wav } from './wav.mjs'
import { prepare } from './speech.mjs'
import * as ort from './engine/ort.wasm.min.mjs'

let studio, session
const report = (message) => postMessage({ message })
async function load(path) {
  const response = await fetch(new URL(path, import.meta.url))
  if (!response.ok)
    throw Error('A voice asset could not be loaded. Check your connection and try again.')
  return new Uint8Array(await response.arrayBuffer())
}
function local() {
  return ['localhost', '127.0.0.1'].includes(location.hostname) && location.port === '8765'
}

self.onmessage = async ({ data: { x, id, level } }) => {
  try {
    let labels
    if (x) {
      prepare(x)
      let clips
      if (!id) {
        if (!local()) throw Error('Use the local edition for free speech.')
        report('Transcribing and translating on this computer…')
        const r = await fetch('/api/reflect', {
          method: 'POST',
          headers: { 'Content-Type': 'audio/wav' },
          body: wav(x),
        })
        const body = await r.json()
        if (!r.ok) throw Error(body.error)
        clips = body.clips.map((s) =>
          readWav(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer),
        )
        labels = { en: body.english, bg: body.bulgarian }
      }
      studio ??= await makeStudio(ort, load, report)
      session = await studio.analyze(x, id, clips)
      level = session.suggested
    }
    const audio = await session.render(level)
    // Transfer the exact timing control alongside Personal. Both use a
    // single neural rendering and switching between them is instantaneous.
    const rhythm = level === 4 ? await session.render(3) : undefined
    const transfer = rhythm ? [audio.buffer, rhythm.buffer] : [audio.buffer]
    postMessage({ level, audio, labels, rhythm, scores: session.scores, regions: session.regions }, transfer)
  } catch (e) {
    const reason = e instanceof Error ? e.message : ''
    const error =
      !reason ||
      reason.length > 175 ||
      /wasm|onnx|tensor|buffer|fetch|import|session/i.test(reason)
        ? 'The voice engine could not start. Try a current desktop browser with more memory, or play a sample.'
        : reason
    postMessage({ error })
  }
}
