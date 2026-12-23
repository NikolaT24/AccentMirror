import { voices, lines } from './speech.mjs'

// A browser needs the timing and cepstra of all 36 examples at startup,
// but only the waveform of the closest reference. Layout is little-endian.
export const catalogue = lines.flatMap((_, i) =>
  voices.map(([prefix, name]) => ({ name, id: i + 1, key: prefix + (i + 1) })),
)
const version = 2
export function pack(samples) {
  // The frame timestamp is implicit. Preserve the float32 playback
  // features and store the second unit vector at one signed byte per band.
  const size = samples.reduce((n, s) => n + 16 + 4 * s.levels.length + 64 * s.frames.length, 8)
  const bytes = new Uint8Array(size)
  const data = new DataView(bytes.buffer)
  let cursor = 0
  function put(value) {
    data.setFloat32(cursor, value, true)
    cursor += 4
  }
  put(version)
  put(samples.length)
  for (const { levels, start, end, frames } of samples) {
    put(levels.length)
    put(start)
    put(end)
    put(frames.length)
    levels.forEach(put)
    for (const { energy, c, p } of frames) {
      put(energy)
      c.forEach(put)
      for (const value of p) data.setInt8(cursor++, Math.round(value * 127))
    }
  }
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
      const energy = next()
      if (energy < 0 || energy > 1) fail()
      const c = Array.from({ length: 12 }, next)
      if (cursor + 12 > data.byteLength) fail()
      const values = Array.from({ length: 12 }, () => data.getInt8(cursor++))
      const norm = Math.hypot(...values)
      if (Math.abs(norm - 127) > 2) fail()
      return { t: start + i * 2, energy, c, p: values.map(v => v / 127) }
    })
    return { ...entry, sample: { levels, start, end, frames } }
  })
  if (cursor !== data.byteLength) fail()
  return references
}
