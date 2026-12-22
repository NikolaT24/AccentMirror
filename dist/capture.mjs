class Recorder extends AudioWorkletProcessor {
  constructor() {
    super()
    this.limit = 15 * sampleRate
    this.buffer = new Float32Array(this.limit)
    this.count = 0
    this.done = false
    this.port.onmessage = () => this.flush()
  }
  flush() {
    if (!this.done) {
      this.done = true
      const samples = this.buffer.slice(0, this.count)
      this.port.postMessage(samples, [samples.buffer])
    }
  }
  process(inputs) {
    const input = inputs[0]?.[0]
    if (this.done) return false
    if (input) {
      const size = Math.min(input.length, this.limit - this.count)
      this.buffer.set(input.subarray(0, size), this.count)
      this.count += size
      if (this.count === this.limit) this.flush()
    }
    return !this.done
  }
}
registerProcessor('voice-capture', Recorder)
