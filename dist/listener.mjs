import { eligible, makeRounds, recordChoice, report, trialAudio } from './listening.mjs'
import { wav } from './wav.mjs'

const $ = id => document.getElementById(id)
const dialog = $('blind')
const previews = [...document.querySelectorAll('[data-listen]')]
const answers = [...document.querySelectorAll('[data-answer]')]
const keys = ['en', 'a', 'b']
let session
let playing

function stop() {
  if (playing) {
    const { audio, url } = playing
    playing = null
    audio.pause()
    audio.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
  $('trialPlay').textContent = 'Play English → A → B'
  $('trialAll').querySelector('use').setAttribute('href', '#i-play')
  for (const button of previews) button.setAttribute('aria-pressed', 'false')
}

function gate() {
  const waiting = !keys.every(key => session.heard.has(key))
  for (const button of answers) button.disabled = waiting
  $('trialNote').textContent = waiting
    ? 'Listen to all three clips before choosing.'
    : 'Choose one response. You can replay any clip first.'
}

function play(key) {
  const toggle = playing && (key === 'all' || playing.key === key)
  stop()
  if (toggle || !session?.clips) return
  const { clips } = session
  const url = URL.createObjectURL(new Blob([wav(clips[key])], { type: 'audio/wav' }))
  const audio = new Audio(url)
  playing = { audio, key, url }
  $('trialPlay').textContent = 'Stop'
  $('trialAll').querySelector('use').setAttribute('href', '#i-stop')
  function highlight() {
    if (playing?.audio !== audio) return
    const part = key === 'all' ? keys[clips.starts.findLastIndex(t => t <= audio.currentTime)] : key
    for (const button of previews) {
      const current = button.dataset.listen
      button.setAttribute('aria-pressed', String(current === part || current === key))
    }
  }
  audio.ontimeupdate = highlight
  highlight()
  audio.onended = () => {
    if (playing?.audio !== audio) return
    for (const item of key === 'all' ? keys : [key]) session.heard.add(item)
    stop()
    gate()
  }
  function failed() {
    if (playing?.audio !== audio) return
    stop()
    $('trialNote').textContent = 'Playback failed. Try playing each clip separately.'
  }
  audio.onerror = failed
  audio.play().catch(failed)
}

function next() {
  const { rounds, votes, take } = session
  const round = rounds[votes.length]
  if (!round) return finish()
  const labels = take.regions[round.index] ?? take.labels
  session.clips = trialAudio(take, round)
  session.heard = new Set()
  $('roundNumber').textContent = (votes.length + 1) + ' of ' + rounds.length
  $('roundName').textContent = round.index < 0 ? 'Full sentence' : 'Phrase comparison'
  $('trialEn').textContent = labels.en
  $('trialBg').textContent = labels.bg
  gate()
  $('trialAll').focus()
}

function finish() {
  const { id, take, first, votes } = session
  const result = report(id, take.sample, first, votes)
  session = { result }
  $('trial').hidden = true
  $('trialSummary').hidden = false
  $('sentenceResult').textContent = result.sentence
  $('sentenceKey').textContent = 'A was ' + votes[0].a + '. B was ' + votes[0].b + '.'
  const counts = $('phraseResults')
  counts.replaceChildren()
  for (const { name, count } of result.phrases) {
    const row = document.createElement('div')
    const n = document.createElement('strong')
    n.textContent = String(count)
    row.append(document.createTextNode(name), n)
    counts.append(row)
  }
  const control = votes.find(v => v.type === 'control')
  const response = { a: 'A', b: 'B', neither: 'Neither', tie: 'No clear difference' }
  $('controlResult').textContent = 'One extra pair played the same clip twice. Your response was “' +
    response[control.vote] + '”. That pair is excluded from the counts.'
  $('sentenceResult').focus()
}

for (const button of previews) button.onclick = () => play(button.dataset.listen)
for (const button of answers) button.onclick = () => {
  if (!session?.clips || button.disabled) return
  stop()
  session.votes.push(recordChoice(session.rounds[session.votes.length], button.dataset.answer))
  next()
}
$('saveVotes').onclick = () => {
  if (!session?.result) return
  const blob = new Blob([JSON.stringify(session.result, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.download = 'AccentMirror-responses.json'
  const url = URL.createObjectURL(blob)
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function clear() {
  stop()
  session = null
  for (const id of ['trialEn', 'trialBg', 'sentenceResult', 'sentenceKey', 'controlResult'])
    $(id).textContent = ''
  $('phraseResults').replaceChildren()
}
dialog.onclose = () => { if (!dialog.open) clear() }
export function closeComparison() {
  if (dialog.open) dialog.close()
  clear()
}

export function canCompare(take) {
  return eligible(take).some(r => r.usable)
}

export function openComparison(take, id, first) {
  const rounds = makeRounds(eligible(take))
  if (!rounds.length) return
  clear()
  session = { take, id, first, rounds, votes: [] }
  $('trial').hidden = false
  $('trialSummary').hidden = true
  dialog.showModal()
  next()
}
