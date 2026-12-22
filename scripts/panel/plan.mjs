// Allocate an equal number of Personal-first and Rhythm-first comparisons.
// The extra control repeats one Bulgarian rendition exactly.
export function plan(random = Math.random) {
  function shuffle(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      const value = items[i]
      items[i] = items[j]
      items[j] = value
    }
    return items
  }
  const left = shuffle(['personal', 'personal', 'rhythm', 'rhythm'])
  const trials = left.map((a, i) => ({
    prompt: i + 1, type: 'pair', a, b: a === 'personal' ? 'rhythm' : 'personal',
  }))
  const same = random() < 0.5 ? 'rhythm' : 'personal'
  const prompt = Math.floor(random() * 4) + 1
  trials.push({ prompt, type: 'control', a: same, b: same })
  // Separate the two appearances of a prompt by at least one other trial.
  for (let n = 0; n < 20; n++) {
    shuffle(trials)
    if (!trials.some((r, i) => r.prompt === trials[i - 1]?.prompt)) return trials
  }
  return [...trials.filter(r => r.prompt === prompt).slice(0, 1),
    ...trials.filter(r => r.prompt !== prompt), ...trials.filter(r => r.prompt === prompt).slice(1)]
}
