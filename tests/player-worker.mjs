// Bridge browser worker globals to a real Node thread. Use the same ONNX models as the app.
import { parentPort } from 'node:worker_threads'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import * as ort from '../dist/engine/ort.wasm.min.mjs'

const root = new URL('../dist/', import.meta.url)
ort.env.wasm.wasmPaths = fileURLToPath(new URL('engine/', root))
globalThis.self = globalThis
globalThis.postMessage = (data, transfer) => parentPort.postMessage(data, transfer)
globalThis.fetch = async (url) => {
  if (!url.href.startsWith(root.href)) throw Error('Expected only bundled voice files')
  return new Response(await readFile(url))
}
await import('../dist/voice-worker.mjs')
parentPort.on('message', data => self.onmessage({ data }))
