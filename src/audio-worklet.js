class CaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.length = options.processorOptions.chunkSamples;
    this.buffer = new Float32Array(this.length);
    this.offset = 0;
    this.position = 0;
    this.previous = 0;
    this.total = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input?.length) return true;
    const start = this.total;
    const limit = start + input.length - (sampleRate === 16000 ? 0 : 1);
    const ratio = sampleRate / 16000;
    while (this.position < limit) {
      const floor = Math.floor(this.position);
      const index = floor - start;
      const a = index < 0 ? this.previous : input[index];
      const b = input[index + 1] ?? a;
      this.buffer[this.offset++] = a + (b - a) * (this.position - floor);
      this.position += ratio;
      if (this.offset === this.length) {
        const packet = this.buffer;
        this.port.postMessage({ samples: packet.buffer }, [packet.buffer]);
        this.buffer = new Float32Array(this.length);
        this.offset = 0;
      }
    }
    this.previous = input[input.length - 1];
    this.total += input.length;
    return true;
  }
}

registerProcessor('llada-capture', CaptureProcessor);
