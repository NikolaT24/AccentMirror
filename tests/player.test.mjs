// Run with node --test tests/player.test.mjs.
// Set ACCENTMIRROR_ENGINE=1 to run the real voice worker and ONNX models.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import { setTimeout as sleep } from 'node:timers/promises'
import { assets, byId, all, downloads, workers } from './player-platform.mjs'
import { lines } from '../dist/speech.mjs'
import { readWav } from '../dist/wav.mjs'
await import('../dist/app.mjs')

const tab = (take) => all('[data-take]').find(button => button.dataset.take === take)
const mode = (n) => all('[data-level]').find(button => Number(button.dataset.level) === n)
const phrase = (n) => {
  byId('change').click()
  byId('choices').children[n - 1].click()
  assert.equal(byId('line').textContent, lines[n - 1].en)
}
const view = (name) => {
  const visible = ['start', 'busy', 'listen'].filter(id => !byId(id).hidden)
  assert.deepEqual(visible, [name], byId('message').textContent || 'Unexpected studio state')
}
const names = ['plain', 'light', 'stronger', 'rhythm', 'personal']
const demo = (id, level) => assets('audio/demo/' + id + (level === 'en' ? '' : '-' + level) + '.wav')
const decode = bytes => readWav(new Uint8Array(bytes).buffer)
function togglePitch(enabled) {
  assert(!byId('pitchOption').hidden)
  byId('followPitch').checked = enabled
  byId('followPitch').onchange()
}

async function pitchExport() {
  assert.match(byId('pitchStatus').textContent, /Following the English pitch/)
  byId('save').click()
  const { filename, blob } = downloads.at(-1)
  assert.equal(filename, 'AccentMirror-sample-light-intonation-simulated-bg.wav')
  return readWav(await blob.arrayBuffer())
}

async function checkExport(id, level) {
  // A click can start an asynchronous fetch. Wait only while the loading panel is visible.
  const limit = Date.now() + 5000
  while (!byId('busy').hidden && Date.now() < limit) await sleep(2)
  view('listen')
  const mirror = typeof level === 'number' && level > 0
  assert.equal(tab(mirror ? 'mirror' : String(level)).getAttribute('aria-pressed'), 'true')
  assert.equal(byId('strength').hidden, !mirror)
  if (mirror) assert.equal(mode(level).getAttribute('aria-pressed'), 'true')
  assert.equal(byId('spoken').textContent, lines[id - 1][level === 'en' ? 'en' : 'bg'])
  const count = downloads.length
  byId('save').click()
  assert.equal(downloads.length, count + 1)
  const { filename, blob } = downloads.at(-1)
  const suffix = level === 'en' ? 'english' : names[level] + '-simulated-bg'
  assert.equal(filename, 'AccentMirror-sample-' + suffix + '.wav')
  assert.equal(blob.type, 'audio/wav')
  const actual = readWav(await blob.arrayBuffer())
  const expected = decode(await demo(id, level))
  assert.equal(actual.length, expected.length)
  // Going from PCM16 to float and back permits a single quantization step.
  assert(actual.every((x, i) => Math.abs(x - expected[i]) <= 1 / 32768))
}

afterEach(() => {
  byId('reset').click()
  byId('followPitch').checked = false
  byId('startMode').value = 'auto'
  view('start')
  assert(byId('regional').hidden)
  assert.equal(byId('usScore').textContent, '')
  assert.equal(byId('ukScore').textContent, '')
  for (const { url } of downloads) assert.equal(resolveObjectURL(url), undefined)
  downloads.length = 0
})

for (const [i] of lines.entries()) {
  const id = i + 1
  test('sample ' + id + ' switches modes, seeks and exports the selected audio', async () => {
    phrase(id)
    await byId('sample').click()
    await checkExport(id, 4)
    assert(!byId('regional').hidden)
    assert.match(byId('regionalTitle').textContent, /Synthetic demo/)
    const [us, uk] = [[79, 81], [85, 83], [82, 83], [79, 83]][i]
    for (const [region, score] of [['us', us], ['uk', uk]]) {
      assert.equal(byId(region + 'Meter').value, score)
      assert.equal(byId(region + 'Score').textContent, score + '%')
      assert.equal(byId(region + 'Meter').getAttribute('aria-valuetext'), score + '%')
    }
    assert.equal(all('#segments button').length, lines[i].enCuts.length - 1)
    all('#segments button')[0].click()
    assert.equal(byId('pairAction').textContent, 'Stop')
    assert.equal(all('[data-part]')[0].getAttribute('aria-pressed'), 'true')
    byId('comparePhrase').click()
    assert.equal(byId('pairAction').textContent, 'Play all three')
    all('[data-part]')[2].click()
    assert.equal(all('[data-part]')[2].getAttribute('aria-pressed'), 'true')
    byId('play').click()
    assert.equal(byId('pairAction').textContent, 'Play all three')
    for (const n of [3, 1, 2, 4]) {
      mode(n).click()
      await checkExport(id, n)
      assert.equal(byId('pitchOption').hidden, n !== 1)
    }
    byId('play').click()
    assert.equal(byId('play').getAttribute('aria-label'), 'Play audio')
    byId('seek').oninput({ target: { value: '0.5' } })
    assert(Math.abs(Number(byId('seek').value) - 0.5) < 0.001)
    for (const [key, level] of [['0', 0], ['en', 'en'], ['mirror', 4]]) {
      await tab(key).click()
      await checkExport(id, level)
    }
    byId('details').click()
    assert.equal(byId('details').getAttribute('aria-expanded'), 'true')
    assert.equal(all('.scoreline').length, 9)
    all('.scoreline')[0].querySelector('button').click()
    byId('details').click()
    assert(byId('scores').hidden)
  })
}

test('Light follows intonation only on request, preserving every original export', async () => {
  phrase(1)
  byId('startMode').value = 'light'
  await byId('sample').click()
  assert.equal(byId('followPitch').checked, false)
  await checkExport(1, 1)
  togglePitch(true)
  const adjusted = await pitchExport()
  const original = decode(await demo(1, 1))
  assert.equal(adjusted.length, original.length)
  assert(adjusted.some((x, i) => Math.abs(x - original[i]) > 1 / 32768))
  togglePitch(false)
  await checkExport(1, 1)
  togglePitch(true)
  assert.deepEqual(await pitchExport(), adjusted)
  for (const [key, level] of [['en', 'en'], ['0', 0]]) {
    await tab(key).click()
    assert(byId('pitchOption').hidden)
    await checkExport(1, level)
  }
  await tab('mirror').click()
  assert.deepEqual(await pitchExport(), adjusted)
  for (const n of [2, 3, 4]) {
    mode(n).click()
    await checkExport(1, n)
    assert(byId('pitchOption').hidden)
  }
  assert(!byId('pairs').hidden)
  byId('reset').click()
  assert(byId('pitchOption').hidden)
  await byId('sample').click()
  assert(byId('followPitch').checked)
  assert.deepEqual(await pitchExport(), adjusted)
})

test('missing timing or uncertain matching leaves only original Light', async t => {
  phrase(1)
  byId('startMode').value = 'light'
  byId('followPitch').checked = true
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  for (const missing of [true, false]) {
    globalThis.fetch = async path => {
      if (missing && path.endsWith('/light-regions.json')) return new Response(null, { status: 404 })
      if (!missing && path.endsWith('/regions.json')) {
        const [meta] = JSON.parse(await assets(path))
        return Response.json([{ ...meta, scores: [], suggested: 3 }])
      }
      return fetch(path)
    }
    await byId('sample').click()
    assert(byId('pitchOption').hidden)
    assert.equal(byId('regional').hidden, !missing)
    await checkExport(1, 1)
    byId('reset').click()
  }
})

test('unvoiced input reports no adjustment and preserves the Light filename', async t => {
  phrase(1)
  byId('startMode').value = 'light'
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  globalThis.fetch = async path => {
    if (path === 'audio/demo/1.wav') {
      const silent = await assets(path)
      silent.fill(0, 44)
      return new Response(silent)
    }
    return fetch(path)
  }
  await byId('sample').click()
  togglePitch(true)
  assert.match(byId('pitchStatus').textContent, /original Light/)
  await checkExport(1, 1)
})

test('cancel discards a late sample response', async () => {
  const load = byId('sample').click()
  view('busy')
  byId('abort').click()
  await load
  view('start')
  assert.equal(byId('spoken').textContent, '')
  assert(byId('message').hidden)
})

test('guided start mode selects the requested audio and tolerates blocked storage', async t => {
  const choice = byId('startMode')
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get() { throw Error('Storage unavailable') },
  })
  t.after(() => {
    choice.value = 'auto'
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  })
  phrase(2)
  for (const [mode, level] of [['light', 1], ['stronger', 2], ['rhythm', 3], ['invalid', 4]]) {
    choice.value = mode
    choice.onchange()
    assert.match(byId('message').textContent, /this page only/)
    await byId('sample').click()
    await checkExport(2, level)
    byId('reset').click()
    assert.equal(choice.value, mode)
  }
})

test('Light renders first, then Rhythm and Personal share a single comparison', async t => {
  const choice = byId('startMode')
  t.after(() => { choice.value = 'auto' })
  choice.value = 'light'
  phrase(2)
  await byId('sample').click()
  byId('details').click()
  all('#scores button').find(button => /Regenerate/.test(button.textContent)).click()
  const worker = workers.at(-1)
  t.after(() => worker.terminate())
  assert.equal(worker.sent[0].level, 1)
  const meta = JSON.parse(await assets('audio/demo/regions.json'))[1]
  if (worker.thread) {
    const data = await worker.result
    assert.equal(data.level, 1)
    assert.equal(data.rhythm, undefined)
    assert.deepEqual(data.regions, [])
  } else {
    const lightRegions = JSON.parse(await assets('audio/demo/light-regions.json'))[1]
    worker.onmessage({ data: { ...meta, level: 1, regions: [], lightRegions, audio: decode(await demo(2, 1)) } })
  }
  view('listen')
  assert(!byId('personal').hidden)
  assert(byId('pairs').hidden)
  assert.equal(mode(1).getAttribute('aria-pressed'), 'true')
  assert(!byId('pitchOption').hidden)
  mode(3).click()
  assert.equal(worker.sent[1].level, 3)
  if (worker.thread) {
    const data = await worker.result
    assert.equal(data.level, 3)
    assert.equal(data.personal.length, data.audio.length)
    assert(data.personal.some((v, k) => Math.abs(v - data.audio[k]) > 0.001))
  } else {
    worker.onmessage({ data: { ...meta, level: 3, audio: decode(await demo(2, 3)),
      personal: decode(await demo(2, 4)) } })
  }
  view('listen')
  assert(!byId('pairs').hidden)
  assert(byId('pitchOption').hidden)
  assert(!byId('blindOpen').hidden)
  assert.equal(all('#segments button').length, lines[1].enCuts.length - 1)
  mode(4).click()
  assert.equal(mode(4).getAttribute('aria-pressed'), 'true')
  mode(1).click()
  assert(!byId('pitchOption').hidden)
  assert.equal(worker.sent.length, 2)
  assert.equal(choice.value, 'light')
})

test('missing samples, empty files and unsupported recording recover to the start screen', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response(null, {status: 404})
    await byId('sample').click()
    view('start')
    assert.match(byId('message').textContent, /unavailable/)
  } finally {
    globalThis.fetch = original
  }
  await byId('file').onchange({target: {files: [new Blob()]}})
  view('start')
  assert.match(byId('message').textContent, /nonempty/)
  await byId('mic').click()
  view('start')
  assert(!byId('message').hidden)
  assert(!byId('mic').disabled)
})

test('cancelling during a permission prompt releases a late microphone stream', async (t) => {
  let resolvePermission, closed = 0, stopped = 0
  globalThis.AudioContext = class {
    async resume() {}
    async close() { closed++ }
  }
  window.AudioWorkletNode = class {}
  navigator.mediaDevices = {
    getUserMedia: () => new Promise(resolve => { resolvePermission = resolve }),
  }
  t.after(() => {
    delete globalThis.AudioContext
    delete window.AudioWorkletNode
    delete navigator.mediaDevices
  })
  const pending = byId('mic').click()
  await Promise.resolve()
  assert(!byId('cancelarea').hidden)
  byId('cancel').click()
  resolvePermission({ getTracks: () => [{ stop: () => stopped++ }] })
  await pending
  view('start')
  assert.equal(closed, 1)
  assert.equal(stopped, 1)
  assert(!byId('mic').disabled)
  assert(byId('message').hidden)
})

test('regeneration sends numeric levels, reuses cached audio and terminates on reset', async (t) => {
  phrase(1)
  await byId('sample').click()
  byId('details').click()
  const regenerate = all('#scores button').find(button => /Regenerate/.test(button.textContent))
  regenerate.click()
  const worker = workers.at(-1)
  t.after(() => worker.terminate())
  assert.equal(worker.sent[0].id, 1)
  assert(worker.sent[0].x instanceof Float32Array)
  const complete = async level => {
    view('busy')
    if (worker.thread) {
      const result = await worker.result
      assert.equal(result.level, level)
      assert(result.audio.every(x => Number.isFinite(x) && Math.abs(x) <= 1))
      assert(result.audio.some(x => Math.abs(x) > 0.1))
    } else {
      const [meta] = JSON.parse(await assets('audio/demo/regions.json'))
      worker.onmessage({ data: { ...meta, level, rhythm: decode(await demo(1, 3)), audio: decode(await demo(1, level)) } })
    }
    view('listen')
  }
  await complete(4)
  await tab('0').click()
  assert.equal(worker.sent.at(-1).level, 0)
  await complete(0)
  const count = worker.sent.length
  await tab('mirror').click()
  assert.equal(worker.sent.length, count)
  mode(3).click()
  assert.equal(worker.sent.length, count)
  assert.equal(mode(3).getAttribute('aria-pressed'), 'true')
  byId('reset').click()
  assert(worker.terminated)
  worker.onmessage({ data: { error: 'stale event' } })
  view('start')
  assert(byId('message').hidden)
})

test('blind-first bypasses labelled autoplay, requires completed clips and releases pending audio', async (t) => {
  const BaseAudio = globalThis.Audio
  const created = []
  const played = []
  const originalPlay = BaseAudio.prototype.play
  BaseAudio.prototype.play = function () {
    played.push(this)
    return originalPlay.call(this)
  }
  globalThis.Audio = class extends BaseAudio {
    constructor(url) {
      super(url)
      created.push(this)
    }
  }
  t.after(() => {
    globalThis.Audio = BaseAudio
    BaseAudio.prototype.play = originalPlay
    byId('blindFirst').checked = false
  })
  phrase(1)
  byId('startMode').value = 'light'
  byId('followPitch').checked = true
  byId('blindFirst').checked = true
  await byId('sample').click()
  assert(byId('blind').open)
  assert(byId('regional').hidden)
  assert(byId('pitchOption').hidden)
  assert.equal(played.length, 0)
  const answers = all('[data-answer]')
  assert(answers.every(b => b.disabled))
  byId('trialAll').click()
  const interrupted = created.at(-1), url = interrupted.src
  byId('trialAll').click()
  assert.equal(resolveObjectURL(url), undefined)
  interrupted.onended()
  assert(answers.every(b => b.disabled))
  const buttons = all('.trialRow button')
  for (const [i, button] of buttons.entries()) {
    button.click()
    created.at(-1).onended()
    assert.equal(answers.every(b => b.disabled), i < 2)
  }
  answers[0].click()
  assert(answers.every(b => b.disabled))
  byId('trialAll').click()
  const last = created.at(-1), pending = last.src
  byId('reset').click()
  assert(!byId('blind').open)
  assert.equal(resolveObjectURL(pending), undefined)
  last.onended()
  assert.equal(byId('trialEn').textContent, '')
})
