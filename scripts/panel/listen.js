const buttons = [$('english'), $('left'), $('right')]
const votes = [...$('votes').querySelectorAll('button')]
const heard = new Set()
let session, trials, tracks, active, failed, downloaded
let index = 0

// Join canonical PCM16 clips in one WAV so a single gesture can start
// the entire sequence without an automatic playback permission.
function makeTracks(trial) {
  const item = items[trial.prompt - 1]
  const clips = [item.en, item[trial.a], item[trial.b]].map(data =>
    Uint8Array.from(atob(data), c => c.charCodeAt(0)))
  const rate = new DataView(clips[0].buffer).getUint32(28, true)
  const gap = Math.round(0.36 * rate / 2) * 2
  const body = clips.reduce((n, clip) => n + clip.length - 44, gap * 2)
  const bytes = new Uint8Array(body + 44)
  const view = new DataView(bytes.buffer)
  bytes.set(clips[0].subarray(0, 44))
  view.setUint32(4, body + 36, true)
  view.setUint32(40, body, true)
  let pos = 44
  const starts = []
  for (const clip of clips) {
    starts.push((pos - 44) / rate)
    bytes.set(clip.subarray(44), pos)
    pos += clip.length - 44 + gap
  }
  return { wav: [...clips, bytes], starts }
}
function refresh() {
  $('credits').textContent = t('Audio credits', 'Източници на аудиозаписите')
  $('start').disabled = !$('eligible').checked || !$('blind').checked
  $('number').textContent = t('Round ' + (index + 1) + ' of 5', 'Серия ' + (index + 1) + ' от 5')
  $('all').textContent = active
    ? t('■   Stop', '■   Стоп')
    : t('▶   English  →  A  →  B', '▶   Английски  →  A  →  B')
  const ready = heard.size === 3 && !active
  $('hint').textContent = failed
    ? t('Playback failed. Try again in a browser.', 'Грешка при възпроизвеждането. Опитайте отново в браузър.')
    : ready ? t('Choose one answer to continue.', 'Изберете отговор, за да продължите.')
      : t('Listen to all three clips to unlock the answers.', 'Изслушайте и трите записа, за да отговорите.')
  for (const button of votes) button.disabled = !ready
  buttons.forEach((button, i) => button.classList.toggle('heard', heard.has(i)))
  if (downloaded) $('saved').textContent = t('Check your downloads for ', 'Потърсете в изтеглените файлове ') + downloaded
}
function stop() {
  if (!active) return
  const { audio } = active
  active = null
  audio.onended = audio.ontimeupdate = audio.onerror = null
  audio.pause()
  URL.revokeObjectURL(audio.src)
  audio.removeAttribute('src')
  audio.load()
  $('progress').value = 0
  for (const button of buttons) button.classList.remove('playing')
  refresh()
}
function play(i) {
  stop()
  failed = false
  const audio = new Audio()
  active = { audio }
  const current = active
  audio.onerror = () => {
    if (active !== current) return
    failed = true
    stop()
  }
  audio.onended = () => {
    if (active !== current) return
    if (i === 3) buttons.forEach((_, k) => heard.add(k))
    else heard.add(i)
    stop()
  }
  audio.ontimeupdate = () => {
    if (active !== current) return
    const part = i === 3 ? tracks.starts.filter(v => v <= audio.currentTime).length - 1 : i
    buttons.forEach((button, k) => button.classList.toggle('playing', part === k))
    if (audio.duration) $('progress').value = audio.currentTime / audio.duration
  }
  audio.src = URL.createObjectURL(new Blob([tracks.wav[i]], { type: 'audio/wav' }))
  audio.ontimeupdate()
  refresh()
  audio.play().catch(audio.onerror)
}
function next() {
  heard.clear()
  failed = false
  if (index === trials.length) {
    $('round').hidden = true
    $('done').hidden = false
    $('thanks').focus()
    return
  }
  tracks = makeTracks(trials[index])
  document.querySelectorAll('.steps i').forEach((el, i) => {
    el.className = i === index ? 'current' : i < index ? 'past' : ''
  })
  refresh()
  $('question').focus()
}
$('start').onclick = () => {
  if ($('start').disabled || trials) return
  trials = plan()
  session = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    v => v.toString(16).padStart(2, '0')).join('')
  $('intro').hidden = true
  $('round').hidden = false
  next()
}
$('eligible').onchange = $('blind').onchange = refresh
$('all').onclick = () => active ? stop() : play(3)
buttons.forEach((button, i) => { button.onclick = () => play(i) })
for (const vote of votes) vote.onclick = () => {
  if (active || heard.size !== 3 || index >= trials.length) return
  trials[index++].vote = vote.id
  next()
}
let result
$('save').onclick = () => {
  if (!trials || index !== trials.length) return
  result ??= { format: 'AccentMirror panel v1', studyId, session, language, eligible: true, blind: true, trials }
  const name = 'AccentMirror-panel-' + session.slice(0, 12)
  saveJSON(name, result)
  downloaded = name + '.json'
  refresh()
}
window.addEventListener('pagehide', stop)
$('eligible').checked = $('blind').checked = false
translate()
