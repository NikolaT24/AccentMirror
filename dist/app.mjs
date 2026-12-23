import { canCompare, closeComparison, openComparison } from './listener.mjs'
import { sequence } from './excerpts.mjs'
import { followIntonation } from './intonation.mjs'
import { regionalScores } from './regions.mjs'
import { SR, lines, clamp } from './speech.mjs'
import { readWav, wav } from './wav.mjs'
import { attach, listen, meter, plot } from './visual.mjs'

const $ = (id) => document.getElementById(id)
const all = (selector) => [...document.querySelectorAll(selector)]
const icon = (el, name) => el.querySelector('use').setAttribute('href', '#i-' + name)
const show = (el, yes) => {
  el.hidden = !yes
}
const view = (page) => {
  for (const id of ['start', 'busy', 'listen']) show($(id), id === page)
}
const describe = (el, value) => el.setAttribute('aria-label', value)
const sentence = (id) => lines[id - 1] ?? { en: 'Say a short sentence in your own words.', bg: '' }
const stamp = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
const errorText = (e) => (e instanceof Error ? e.message : String(e))
let id = 1,
  job = 0,
  ctx,
  recording,
  voice,
  take,
  preview
let chosen = 'mirror',
  intensity = 1
const player = new Audio()
let url = null,
  current,
  matchButton,
  animation
attach($('wave'))

function message(value = '') {
  $('message').textContent = value
  show($('message'), !!value)
}
function busy(title, detail = 'Your recording stays on this device.') {
  message()
  $('status').textContent = title
  $('detail').textContent = detail
  view('busy')
}
function cleanPlayer() {
  updatePlay(false)
  stopReference()
  player.pause()
  player.removeAttribute('src')
  player.load()
  cancelAnimationFrame(animation)
  if (url) URL.revokeObjectURL(url)
  url = null
  current = null
}
function reset(focus = true) {
  ++job
  closeComparison()
  cleanPlayer()
  voice?.terminate()
  voice = null
  stopInput()
  if (ctx) {
    ctx.close().catch(() => {})
    ctx = null
  }
  take = null
  selectedRegion = null
  message()
  $('scores').replaceChildren()
  renderRegional()
  $('segments').replaceChildren()
  show($('pairs'), false)
  $('details').setAttribute('aria-expanded', 'false')
  show($('scores'), false)
  $('file').value = ''
  $('spoken').textContent = ''
  $('caption').textContent = ''
  show($('pitchOption'), false)
  $('pitchStatus').textContent = ''
  $('track').getContext('2d').clearRect(0, 0, $('track').width, $('track').height)
  chosen = 'mirror'
  intensity = 1
  view('start')
  if (focus) $('mic').focus({ preventScroll: true })
}
function fail(err) {
  reset()
  message(errorText(err))
}
$('reset').onclick = $('abort').onclick = $('cancel').onclick = () => reset()
window.addEventListener('pagehide', () => reset(false))
$('help').onclick = () => $('about').showModal()
for (const x of all('.close')) x.onclick = () => x.closest('dialog').close()
for (const d of all('dialog'))
  d.onclick = (e) => {
    if (e.target !== d) return
    const r = d.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      d.close()
  }
$('change').onclick = () => $('phrases').showModal()

const startMode = $('startMode')
const preferenceKey = 'accentmirror.startMode'
const startingLevels = { light: 1, stronger: 2, rhythm: 3 }
function validMode(value) {
  return Object.hasOwn(startingLevels, value) ? value : 'auto'
}
function firstLevel() {
  if (!id || $('blindFirst').checked) return undefined
  return startingLevels[validMode(startMode.value)]
}
function syncStartMode() {
  startMode.disabled = !!recording || !!$('blindFirst').checked
}
startMode.value = 'auto'
try {
  startMode.value = validMode(localStorage.getItem(preferenceKey))
} catch {
  // Storage can be blocked even on a working local studio.
}
startMode.onchange = () => {
  const mode = validMode(startMode.value)
  try {
    if (mode === 'auto') localStorage.removeItem(preferenceKey)
    else localStorage.setItem(preferenceKey, mode)
  } catch {
    message('Your browser blocked saving this setting. The change applies to this page only.')
  }
}
$('blindFirst').onchange = syncStartMode
syncStartMode()

function option(n) {
  const button = document.createElement('button')
  button.textContent = n ? sentence(n).en : 'Free speech · Record your own sentence'
  button.dataset.value = n
  button.setAttribute('aria-pressed', String(n === id))
  button.onclick = () => {
    id = n
    $('line').textContent = sentence(n).en
    $('instruction').textContent = n ? 'Read aloud in English' : 'Speak freely in English'
    $('phrases').close()
    for (const item of all('#choices button'))
      item.setAttribute('aria-pressed', String(+item.dataset.value === id))
    message()
    show($('sample'), !!id)
    show($('guidedOptions'), !!id)
    show(document.querySelector('#actions .rule'), !!id)
  }
  $('choices').append(button)
}
lines.forEach((_, i) => option(i + 1))
if (['127.0.0.1', 'localhost'].includes(location.hostname) && location.port === '8765') {
  fetch('/api/health')
    .then((r) => r.json())
    .then(({ free }) => {
      if (free) {
        option(0)
        show($('freehint'), false)
      }
    })
    .catch(() => {})
}

async function example(path) {
  const r = await fetch('audio/demo/' + path)
  if (!r.ok) throw Error('The sample is unavailable. Check your connection and try again.')
  return r.arrayBuffer()
}
async function sampleMode(level) {
  const prompt = id
  const [data, lightRegions] = await Promise.all([
    example(prompt + '-' + level + '.wav'),
    // Missing optional timings should never prevent original Light playback.
    level === 1 ? example('light-regions.json')
      .then(bytes => JSON.parse(new TextDecoder().decode(bytes))[prompt - 1])
      .catch(() => null) : null,
  ])
  return { audio: readWav(data), lightRegions }
}
$('sample').onclick = async () => {
  const token = ++job
  busy('Loading the sample…', 'A synthetic speaker reads the selected phrase.')
  try {
    const level = firstLevel()
    const [x, y, control, data, preset] = await Promise.all([
      example(id + '.wav'),
      example(id + '-4.wav'),
      example(id + '-3.wav'),
      example('regions.json'),
      level === 1 || level === 2 ? sampleMode(level) : null,
    ])
    if (token !== job) return
    take = {
      sample: true,
      precomputed: true,
      clips: { en: readWav(x), 4: readWav(y), 3: readWav(control) },
      labels: sentence(id),
      ...JSON.parse(new TextDecoder().decode(data))[id - 1],
    }
    if (preset) {
      take.clips[level] = preset.audio
      take.lightRegions = preset.lightRegions
    }
    intensity = level ?? take.suggested
    ready()
  } catch (e) {
    if (token === job) fail(e)
  }
}

function stopInput() {
  if (recording) {
    const { work, stream, interval, source, timeout } = recording
    clearTimeout(timeout)
    recording = null
    if (work) {
      work.port.onmessage = null
      work.port.close()
      work.disconnect()
    }
    clearInterval(interval)
    source?.disconnect()
    stream?.getTracks().forEach((t) => {
      t.onended = null
      t.stop()
    })
  }
  listen(false)
  $('mic').classList.remove('record')
  $('mic').disabled = false
  icon($('mic'), 'mic')
  describe($('mic'), 'Start recording')
  $('change').disabled = false
  $('blindFirst').disabled = false
  syncStartMode()
  $('time').textContent = 'Up to 15 seconds'
  $('recordLabel').textContent = 'Tap to record'
  show($('actions'), true)
  show($('cancelarea'), false)
}
async function resample(buffer) {
  if (!buffer.length || buffer.duration > 15.1)
    throw Error('Choose a clip that lasts up to 15 seconds.')
  const context = new OfflineAudioContext(
    1,
    Math.min(15 * SR, Math.ceil(buffer.duration * SR)),
    SR,
  )
  const src = context.createBufferSource()
  src.buffer = buffer
  src.connect(context.destination)
  src.start()
  return (await context.startRendering()).getChannelData(0).slice()
}
async function microphone() {
  if (recording?.work) {
    $('mic').disabled = true
    recording.work.port.postMessage('stop')
    return
  }
  if (recording) return
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode)
    return fail(
      'This browser can’t record here. Open the full app in a current browser or use an audio file.',
    )
  const token = ++job
  message()
  $('recordLabel').textContent = 'Allow microphone access'
  $('mic').disabled = true
  $('change').disabled = true
  $('blindFirst').disabled = true
  startMode.disabled = true
  show($('actions'), false)
  show($('cancelarea'), true)
  const session = (recording = {})
  try {
    const context = (ctx = new AudioContext())
    await context.resume()
    if (token !== job) return
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: true,
      },
    })
    if (token !== job) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    session.stream = stream
    stream.getAudioTracks()[0].onended = () => {
      if (token === job) fail('The microphone disconnected. Reconnect it or use an audio file.')
    }
    await context.audioWorklet.addModule('capture.mjs')
    if (token !== job) return
    const work = (session.work = new AudioWorkletNode(context, 'voice-capture', {
      channelCount: 1,
      channelCountMode: 'explicit',
    }))
    work.onprocessorerror = () => {
      if (token === job && recording === session)
        fail('Recording stopped unexpectedly. Try again or use an audio file.')
    }
    const source = (session.source = context.createMediaStreamSource(stream)),
      analyser = context.createAnalyser()
    analyser.fftSize = 1024
    source.connect(analyser)
    source.connect(work)
    work.connect(context.destination)
    let started = context.currentTime
    listen(true)
    const levels = new Float32Array(analyser.fftSize)
    const update = () => {
      const seconds = context.currentTime - started
      $('time').textContent = stamp(Math.min(15, seconds)) + ' / 0:15'
      analyser.getFloatTimeDomainData(levels)
      meter(Math.min(1, 8 * Math.sqrt(levels.reduce((s, v) => s + v * v, 0) / levels.length)))
    }
    update()
    session.interval = setInterval(update, 65)
    session.timeout = setTimeout(() => {
      if (token === job && recording === session) work.port.postMessage('stop')
    }, 15100)
    $('mic').classList.add('record')
    $('mic').disabled = false
    describe($('mic'), 'Stop recording')
    icon($('mic'), 'stop')
    $('recordLabel').textContent = 'Tap to stop'
    work.port.onmessage = async ({ data }) => {
      if (token !== job) return
      stopInput()
      busy('Preparing your take…')
      try {
        if (data.length < context.sampleRate * 0.5)
          throw Error('That was a little short. Read the entire sentence.')
        const b = context.createBuffer(1, data.length, context.sampleRate)
        b.copyToChannel(data, 0)
        const x = await resample(b)
        if (token === job) processTake(x)
      } catch (e) {
        if (token === job) fail(e)
      }
    }
  } catch (e) {
    if (token !== job) return
    fail(
      e.name === 'NotAllowedError'
        ? 'Microphone access is blocked. Allow it in your browser settings, or choose an audio file.'
        : e.name === 'NotFoundError'
          ? 'No microphone was found. Connect one or choose an audio file.'
          : 'The microphone did not start. Close other recording apps or use an audio file.',
    )
  }
}
$('mic').onclick = microphone
$('load').onclick = () => $('file').click()
$('file').onchange = async (e) => {
  const file = e.target.files[0]
  if (!file) return
  const token = ++job
  busy('Opening your clip…')
  try {
    if (file.size > 12 * 1024 * 1024 || !file.size)
      throw Error('Choose a nonempty audio file under 12 MB.')
    const context = (ctx = new AudioContext())
    const audio = await context.decodeAudioData(await file.arrayBuffer()).catch(() => {
      throw Error('I couldn’t read this audio. Try a short WAV or MP3.')
    })
    const x = await resample(audio)
    if (token === job) processTake(x)
  } catch (e) {
    if (token === job) fail(e)
  }
}

function processTake(x, sample = false) {
  if (ctx) {
    ctx.close().catch(() => {})
    ctx = null
  }
  const token = ++job
  busy('Preparing your mirror…', 'The first run loads about 45 MB. Keep this tab open.')
  cleanPlayer()
  voice?.terminate()
  take = { clips: { en: x }, labels: sentence(id), sample, scores: [] }
  try {
    voice = new Worker(new URL('./voice-worker.mjs', import.meta.url), { type: 'module' })
    voice.onerror = () => {
      if (token === job)
        fail(
          'This browser could not load the speech engine. Try an up-to-date desktop browser or a sample.',
        )
    }
    voice.onmessage = ({ data }) => {
      if (token !== job) return
      if (data.error) return fail(data.error)
      if (data.message)
        return busy(
          data.message,
          data.message.startsWith('Loading')
            ? 'About 45 MB on the first run. Your audio stays on this device.'
            : 'Keep this tab open while your device creates the audio.',
        )
      const { level, audio, labels, scores, suggested } = data
      const hadPersonal = !!take.clips[4]
      if (labels) take.labels = labels
      if (data.rhythm) take.clips[3] = data.rhythm
      if (data.personal) take.clips[4] = data.personal
      if (data.regions) take.regions = data.regions
      if (level === 1) take.lightRegions = data.lightRegions
      take.suggested = suggested
      take.clips[level] = audio
      take.scores = scores
      if (!take.initialized) {
        intensity = level
        take.initialized = true
        ready()
      } else {
        if (!hadPersonal && take.clips[4]) {
          fillPairs()
          show($('blindOpen'), canCompare(take))
        }
        playChoice()
      }
    }
    voice.postMessage({ x, id, level: firstLevel() })
  } catch {
    fail('This browser could not start voice processing. Try a sample.')
  }
}
function renderRegional(scores = null) {
  show($('regional'), !!scores)
  show($('regionalHint'), !!id && !!take && !scores)
  $('regionalTitle').textContent = scores
    ? (take.sample ? 'Synthetic demo' : 'Your recording') + ' · Reference similarity'
    : ''
  for (const region of ['us', 'uk']) {
    const result = scores?.[region]
    const value = result ? result.score + '%' : ''
    const gauge = $(region + 'Meter')
    gauge.value = result?.score ?? 0
    gauge.setAttribute('aria-valuetext', value)
    $(region + 'Score').textContent = value
    $(region + 'Parts').textContent = result
      ? 'Sound ' + result.sound + '% · Rhythm ' + result.rhythm + '%'
      : ''
  }
}
function ready() {
  chosen = 'mirror'
  $('outputLabel').textContent = take.sample ? 'Sample mirror' : 'Your mirror'
  show($('details'), !!id)
  show($('sep'), !!id)
  $('details').setAttribute('aria-expanded', 'false')
  show($('scores'), false)
  fillScores()
  fillPairs()
  show($('blindOpen'), canCompare(take))
  const first = !!id && $('blindFirst').checked
  playChoice(!first)
  if (first && canCompare(take)) return startComparison(true)
  renderRegional(regionalScores(take.scores, id))
  if (first) message('No distinct matched pair was available. You can still play this take.')
  $('spoken').focus({ preventScroll: true })
}
function startComparison(first) {
  show($('regional'), false)
  show($('regionalHint'), false)
  openComparison(take, id, first)
}
$('blindOpen').onclick = () => {
  player.pause()
  stopReference()
  startComparison(false)
}
$('blind').addEventListener('close', () => {
  if (take && !$('blind').open) renderRegional(regionalScores(take.scores, id))
})
const key = () => (chosen === 'mirror' ? intensity : chosen)
async function select(next) {
  const token = job
  cleanPlayer()
  chosen = next
  const level = key()
  if (take.clips[level]) return playChoice()
  busy('Creating your comparison…')
  if (take.precomputed) {
    try {
      const { audio, lightRegions } = await sampleMode(level)
      if (token !== job) return
      take.clips[level] = audio
      if (level === 1) take.lightRegions = lightRegions
      playChoice()
    } catch (e) {
      if (token === job) fail(e)
    }
  } else voice.postMessage({ level: Number(level) })
}
for (const button of all('[data-take]')) button.onclick = () => select(button.dataset.take)
for (const button of all('[data-level]'))
  button.onclick = () => {
    intensity = +button.dataset.level
    select('mirror')
  }

const followPitch = $('followPitch')
followPitch.checked = false
followPitch.onchange = () => {
  if (take && !$('pitchOption').hidden) select('mirror')
}

function playbackAudio() {
  const original = take.clips[key()]
  const eligible = key() === 1 && id && take.scores.length && take.suggested === 4 &&
    Array.isArray(take.lightRegions) && take.lightRegions.some(r => r?.usable)
  show($('pitchOption'), eligible)
  const status = $('pitchStatus')
  if (!eligible) {
    status.textContent = ''
    return original
  }
  if (!followPitch.checked) {
    status.textContent = 'Try the rises and falls from the English recording.'
    return original
  }
  // Keep the original Light clip intact across toggles, exports and comparisons.
  take.intonation ??= followIntonation(take.clips.en, original, take.lightRegions)
  if (!take.intonation.applied) {
    status.textContent = 'No reliable pitch adjustment. Playing the original Light version.'
    return original
  }
  status.textContent = 'Following the English pitch where the voice is clear.'
  return take.intonation.audio
}

function playChoice(autoplay = true) {
  view('listen')
  message()
  const english = chosen === 'en'
  const plain = chosen === '0'
  $('spoken').lang = english ? 'en' : 'bg'
  $('spoken').textContent = take.labels[english ? 'en' : 'bg']
  $('tagline').textContent = english
    ? take.sample
      ? 'Synthetic English sample'
      : 'Original recording'
    : plain
      ? 'Simulated voice · Plain Bulgarian'
      : take.sample
        ? 'Sample · Simulated voice'
        : 'Your simulated voice'
  $('caption').textContent = english
    ? take.sample
      ? 'This is the synthetic input used for this example.'
      : 'This is your original recording.'
    : plain
      ? 'The same modeled voice with standard Bulgarian pronunciation and timing.'
      : intensity === 4
        ? take.regions.some(r => r.magnitude > 0)
          ? 'This reading adapts timing and tone to the English recording. Small differences can also come from the microphone or alignment.'
          : 'No appreciable change in tone was detected. This reading matches Rhythm only.'
      : intensity === 3
        ? id && take.scores.length
          ? 'The recording’s timing, pauses and emphasis shape the Bulgarian reading. Compare with Plain Bulgarian to hear the difference.'
          : 'Approximate timing across the whole sentence. No added pronunciation changes. Check the words in both languages.'
        : id && !take.scores.length
          ? 'The phrase match is uncertain. This uses a preset pronunciation and approximate timing.'
          : !id
            ? 'Check the English transcript and Bulgarian translation. The voice and sound changes are approximate.'
            : 'A preset pronunciation example with timing from the English recording.'
  show($('strength'), chosen === 'mirror')
  show($('pairs'), !!take.clips[4] && chosen === 'mirror' && [3, 4].includes(intensity))
  const badge = document.querySelector('#listen .lang')
  badge.className = 'lang ' + (english ? 'en' : 'bg')
  badge.textContent = english ? 'EN' : 'BG'
  for (const button of all('[data-take]'))
    button.setAttribute('aria-pressed', String(button.dataset.take === chosen))
  for (const button of all('[data-level]'))
    button.setAttribute('aria-pressed', String(+button.dataset.level === intensity))
  current = playbackAudio()
  url = URL.createObjectURL(new Blob([wav(current)], { type: 'audio/wav' }))
  player.src = url
  player.load()
  paint()
  if (autoplay) startPlayback()
}
function paint() {
  if (!current) return
  const f = clamp(player.currentTime / (current.length / SR), 0, 1)
  $('seek').value = f
  $('clock').textContent = stamp(player.currentTime) + ' / ' + stamp(current.length / SR)
  $('seek').setAttribute('aria-valuetext', ((current.length / SR) * f).toFixed(1) + ' seconds')
  plot($('track'), current, f)
}
new ResizeObserver(paint).observe($('track'))
function refresh() {
  paint()
  if (!player.paused) animation = requestAnimationFrame(refresh)
}
function updatePlay(playing) {
  icon($('play'), playing ? 'pause' : 'play')
  describe($('play'), playing ? 'Pause audio' : 'Play audio')
}
function startPlayback() {
  stopReference()
  const requested = url
  player.play().catch((e) => {
    if (requested !== url || e.name === 'AbortError') return
    updatePlay(false)
    if (e.name !== 'NotAllowedError')
      message('Playback was interrupted. Try Play or save the WAV.')
  })
}
player.onplay = () => {
  updatePlay(true)
  cancelAnimationFrame(animation)
  refresh()
}
player.onpause = () => {
  updatePlay(false)
  cancelAnimationFrame(animation)
  paint()
}
player.onended = () => {
  updatePlay(false)
  paint()
}
$('play').onclick = () => (player.paused ? startPlayback() : player.pause())
$('seek').oninput = (e) => {
  player.currentTime = (e.target.value * current.length) / SR
  paint()
}
$('save').onclick = () => {
  const link = document.createElement('a')
  const withPitch = key() === 1 && take.intonation?.applied && current === take.intonation.audio
  const variant = withPitch ? 'light-intonation'
    : ['plain', 'light', 'stronger', 'rhythm', 'personal'][Number(key())]
  link.download =
    'AccentMirror-' +
    (take.sample ? 'sample-' : '') +
    (chosen === 'en' ? 'english' : variant + '-simulated-bg') +
    '.wav'
  link.href = url
  link.click()
}
$('details').onclick = () => {
  const open = $('scores').hidden
  show($('scores'), open)
  if (!open) stopReference()
  $('details').setAttribute('aria-expanded', String(open))
  if (open) $('scores').scrollIntoView({ block: 'nearest' })
}
function stopReference() {
  stopPair()
  if (preview) {
    preview.pause()
    preview.removeAttribute('src')
    preview = null
  }
  if (matchButton) {
    icon(matchButton, 'speaker')
    matchButton = null
  }
}
function toggleReference(button, key) {
  const stop = matchButton === button
  stopReference()
  if (stop) return
  player.pause()
  const ref = (preview = new Audio('audio/' + key + '.wav'))
  matchButton = button
  icon(button, 'stop')
  ref.onended = () => {
    if (ref === preview) stopReference()
  }
  ref.play().catch(() => {
    if (ref === preview) {
      stopReference()
      message('This example couldn’t play. Try again.')
    }
  })
}
function fillScores() {
  const target = $('scores')
  target.replaceChildren()
  if (!id) return
  function add(tag, text) {
    const el = document.createElement(tag)
    el.textContent = text
    target.append(el)
    return el
  }
  const score = take.scores[0]
  if (score) {
    add('h3', 'Closest sample · ' + score.score + '% similarity')
    add(
      'p',
      score.name +
        ' matched most closely. Sound pattern ' +
        score.sound +
        '% · Rhythm ' +
        score.rhythm +
        '%.',
    )
    add(
      'p',
      'Play any of the nine synthetic readings. The percentage compares acoustic patterns and timing. It cannot identify your accent, measure fluency or predict a listener’s reaction.',
    )
    for (const entry of take.scores) {
      const row = add('div', '')
      row.className = 'scoreline'
      const button = document.createElement('button')
      button.innerHTML = '<svg><use href="#i-speaker"/></svg>'
      button.append(document.createTextNode(entry.name))
      describe(button, 'Listen to ' + entry.name)
      button.onclick = () => toggleReference(button, entry.key)
      const span = document.createElement('span')
      span.textContent = entry.score + '%'
      row.append(button, span)
    }
  } else
    add('p', 'No reliable phrase match. Try reading the selected sentence again in a quiet room.')
  if (take.precomputed) {
    const button = add('button', 'Regenerate sample on this device')
    button.className = 'pill'
    button.onclick = () => processTake(take.clips.en, true)
  }
}

let pairAudio, pairURL, selectedRegion
const partButtons = all('[data-part]')
function stopPair() {
  if (pairAudio) {
    pairAudio.pause()
    pairAudio.removeAttribute('src')
    pairAudio = null
    URL.revokeObjectURL(pairURL)
    pairURL = null
  }
  for (const button of partButtons) button.setAttribute('aria-pressed', 'false')
  $('pairAction').textContent = 'Play all three'
  icon($('comparePhrase'), 'play')
}
function playPair(keys = ['en', '3', '4']) {
  if (keys.length === 3 && pairAudio) return stopPair()
  stopReference()
  player.pause()
  const { output, times } = sequence(take.clips, selectedRegion, keys)
  pairURL = URL.createObjectURL(new Blob([wav(output)], { type: 'audio/wav' }))
  const audio = (pairAudio = new Audio(pairURL))
  icon($('comparePhrase'), 'stop')
  $('pairAction').textContent = 'Stop'
  const highlight = () => {
    if (pairAudio !== audio) return
    const active = keys[times.findLastIndex(t => t <= audio.currentTime)]
    for (const button of partButtons)
      button.setAttribute('aria-pressed', String(button.dataset.part === active))
  }
  highlight()
  audio.ontimeupdate = highlight
  audio.onended = () => { if (pairAudio === audio) stopPair() }
  audio.play().catch(() => {
    if (pairAudio === audio) {
      stopPair()
      message('The excerpt could not play. Try the full recording.')
    }
  })
}
$('comparePhrase').onclick = () => playPair()
for (const button of partButtons) button.onclick = () => playPair([button.dataset.part])
function fillPairs() {
  const target = $('segments')
  target.replaceChildren()
  selectedRegion = null
  const usable = take.regions?.filter(r => r.usable) ?? []
  show($('personal'), take.suggested === 4)
  if (!usable.length) return
  const first = usable.reduce((a, b) => a.magnitude >= b.magnitude ? a : b)
  const buttons = []
  function choose(region) {
    stopPair()
    selectedRegion = region
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(usable[i] === region)))
    $('pairHint').textContent = region.magnitude === 0
      ? 'Little change here. Try another phrase to compare the sound.'
      : 'Listen to the English, then compare the same Bulgarian voice before and after the tone changes.'
  }
  for (const region of usable) {
    const button = document.createElement('button')
    for (const lang of ['en', 'bg']) {
      const phrase = document.createElement('span')
      phrase.lang = lang
      phrase.textContent = region[lang]
      button.append(phrase)
    }
    button.onclick = () => { choose(region); playPair() }
    buttons.push(button)
    target.append(button)
  }
  choose(first)
}
