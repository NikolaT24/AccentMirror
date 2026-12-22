import { voices, lines } from './speech.mjs'

// A browser needs the timing and cepstra of all 36 examples at startup,
// but only the waveform of the closest reference. Layout is little-endian.
export const catalogue = lines.flatMap((_, i) =>
  voices.map(([prefix, name]) => ({ name, id: i + 1, key: prefix + (i + 1) })),
)
const version = 1
export function pack(samples) {
  const values = [version, samples.length]
  for (const { levels, start, end, frames } of samples) {
    values.push(levels.length, start, end, frames.length, ...levels)
    for (const frame of frames) values.push(frame.t, frame.energy, ...frame.c)
  }
  const bytes = new Uint8Array(values.length * 4)
  const data = new DataView(bytes.buffer)
  values.forEach((value, i) => data.setFloat32(i * 4, value, true))
  return bytes
}

export function unpack(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let cursor = 0
  function fail() { throw Error('The reference data is incomplete. Reinstall the studio files.') }
  function next() {
    if (cursor + 4 > data.byteLength) fail()
    const value = data.getFloat32(cursor, true)
    cursor += 4
    if (!Number.isFinite(value)) fail()
    return value
  }
  if (next() !== version || next() !== catalogue.length) fail()
  const references = catalogue.map((entry) => {
    const n = next(), start = next(), end = next(), length = next()
    if (![n, start, end, length].every(Number.isInteger) ||
        n > 1500 || start < 0 || end <= start || end > n ||
        length !== Math.ceil((end - start) / 2)) fail()
    const levels = Float32Array.from({ length: n }, next)
    const frames = Array.from({ length }, (_, i) => {
      const t = next(), energy = next()
      if (t !== start + i * 2 || energy < 0 || energy > 1) fail()
      return { t, energy, c: Array.from({ length: 12 }, next) }
    })
    return { ...entry, sample: { levels, start, end, frames } }
  })
  if (cursor !== data.byteLength) fail()
  return references
}
