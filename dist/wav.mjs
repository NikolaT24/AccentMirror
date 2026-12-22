import { SR, clamp } from './speech.mjs'
export function wav(x) {
  const data = new ArrayBuffer(44 + 2 * x.length),
    v = new DataView(data)
  const ascii = (pos, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(pos + i, s.charCodeAt(i))
  }
  const num = (pos, n) => v.setUint32(pos, n, true)
  ascii(0, 'RIFF')
  num(4, data.byteLength - 8)
  ascii(8, 'WAVEfmt ')
  num(16, 16)
  num(20, 65537)
  num(24, SR)
  num(28, SR * 2)
  num(32, 1048578)
  ascii(36, 'data')
  num(40, x.length * 2)
  for (let i = 0; i < x.length; i++)
    v.setInt16(44 + 2 * i, Math.round(32767 * clamp(x[i], -1, 1)), true)
  return data
}
export function readWav(bytes) {
  const view = new DataView(bytes)
  if (
    view.getUint32(0) !== 0x52494646 ||
    view.getUint32(8) !== 0x57415645 ||
    view.getUint32(20, true) !== 65537 ||
    view.getUint32(24, true) !== SR ||
    view.getUint16(34, true) !== 16
  )
    throw Error('The speech file has an unexpected format.')
  for (let i = 12; i + 8 <= view.byteLength; ) {
    const len = view.getUint32(i + 4, true)
    if (view.getUint32(i) === 0x64617461 && len <= view.byteLength - i - 8)
      return Float32Array.from(new Int16Array(bytes, i + 8, len / 2), (v) => v / 32768)
    i += 8 + len + (len % 2)
  }
  throw Error('This audio is incomplete.')
}
