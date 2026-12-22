import { excerpt } from './excerpts.mjs'
import { SR } from './speech.mjs'

function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const saved = items[i]
    items[i] = items[j]
    items[j] = saved
  }
  return items
}

// A weak or collapsed alignment can land entirely in a pause. Keep the
// original region numbers, but never present silence as a listening trial.
export function eligible(take) {
  const { clips, regions } = take
  if (!clips[3] || clips[3].length !== clips[4]?.length || !regions) return []
  function audible(clip, [start, end]) {
    return clip.subarray(start, end).some(v => Math.abs(v) > 0.001)
  }
  return regions.map(r => ({
    ...r,
    usable: r.usable && r.magnitude > 0 && audible(clips.en, r.input)
      && audible(clips[3], r.output) && audible(clips[4], r.output),
  }))
}

// Replays never change the labels. Balance A and B over phrase trials,
// independently of the sentence. Insert an identical pair as a control.
export function makeRounds(regions, random = Math.random) {
  const available = regions.flatMap((r, i) => r.usable && r.magnitude > 0 ? [i] : [])
  if (!available.length) return []
  const first = random() < 0.5 ? 3 : 4
  const order = shuffle(available, random)
  const sides = shuffle(order.map((_, i) => (i % 2 ? 7 - first : first)), random)
  const phrases = order.map((index, i) => ({ index, a: sides[i], b: 7 - sides[i] }))
  const same = random() < 0.5 ? 3 : 4
  const index = order[Math.floor(random() * order.length)]
  const control = { index, a: same, b: same }
  const a = random() < 0.5 ? 3 : 4
  return [{ index: -1, a, b: 7 - a }, ...shuffle([...phrases, control], random)]
}

function stats(clip) {
  let peak = 0, power = 0
  for (const sample of clip) {
    peak = Math.max(peak, Math.abs(sample))
    power += sample * sample
  }
  return { peak, rms: Math.sqrt(power / Math.max(clip.length, 1)) }
}

export function pairLevels(a, b) {
  const left = stats(a), right = stats(b)
  if (!left.rms || !right.rms || a.length !== b.length)
    throw Error('This pair has no comparable audio.')
  const target = Math.min(0.078, 0.9 * left.rms / left.peak, 0.9 * right.rms / right.peak)
  return [a.map(v => v * target / left.rms), b.map(v => v * target / right.rms)]
}

export function trialAudio(take, round) {
  const { clips, regions } = take
  const region = regions[round.index]
  const input = region?.input ?? [regions[0].input[0], regions.at(-1).input[1]]
  const output = region?.output ?? [0, clips[3].length]
  const [a, b] = pairLevels(excerpt(clips[round.a], output), excerpt(clips[round.b], output))
  const en = excerpt(clips.en, input)
  const gap = Math.round(SR * 0.36)
  const startA = en.length + gap, startB = startA + a.length + gap
  const all = new Float32Array(startB + b.length)
  all.set(en)
  all.set(a, startA)
  all.set(b, startB)
  return { en, a, b, all, starts: [0, startA / SR, startB / SR] }
}

const names = { 3: 'Rhythm only', 4: 'Personal' }
export function recordChoice(round, vote) {
  if (!['a', 'b', 'tie', 'neither'].includes(vote)) throw Error('Choose a listed response.')
  const type = round.a === round.b ? 'control' : round.index < 0 ? 'sentence' : 'phrase'
  const selected = vote === 'tie' ? 'No clear difference'
    : vote === 'neither' ? 'Neither' : names[round[vote]]
  return { type, phrase: round.index + 1, a: names[round.a], b: names[round.b], vote, selected }
}

export function report(prompt, sample, blindFirst, votes) {
  // Allowlist fields so no audio, filename, device details or scores are saved.
  return {
    format: 'AccentMirror listening comparison v1',
    prompt, source: sample ? 'demo' : 'recording', blindFirst,
    sentence: votes.find(v => v.type === 'sentence')?.selected,
    phrases: ['Personal', 'Rhythm only', 'No clear difference', 'Neither'].map(name => ({
      name, count: votes.filter(v => v.type === 'phrase' && v.selected === name).length,
    })),
    trials: votes.map(({ type, phrase, a, b, vote, selected }) =>
      ({ type, phrase, a, b, vote, selected })),
  }
}
