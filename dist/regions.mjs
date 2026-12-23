// Use only the VCTK readings so both groups share a synthesizer. The paired
// LJ demo uses a different model and would favor its own US reference.
const groups = {
  us: ['us/a/', 'us/b/'],
  uk: ['uk/a/', 'uk/b/', 'scot/a/', 'scot/b/'],
}
const fields = ['score', 'sound', 'rhythm']

// Input is the accepted, single-prompt score list from compare(). The two
// means are independent similarities. Do not rank, rescale or normalize them.
export function regionalScores(scores, id) {
  if (!Array.isArray(scores) || !Number.isInteger(id) || id < 1 || id > 4) return null
  const byKey = new Map()
  for (const entry of scores) {
    if (!entry || typeof entry.key !== 'string' || entry.key.split('/').at(-1) !== String(id)
      || byKey.has(entry.key)) return null
    byKey.set(entry.key, entry)
  }
  const result = {}
  for (const [region, keys] of Object.entries(groups)) {
    const rows = keys.map(key => byKey.get(key + id))
    const mean = {}
    for (const field of fields) {
      const values = rows.map(row => row?.[field])
      if (values.some(n => !Number.isFinite(n) || n < 0 || n > 100)) return null
      mean[field] = Math.round(values.reduce((sum, n) => sum + n, 0) / rows.length)
    }
    result[region] = mean
  }
  return result
}
