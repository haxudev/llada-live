import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/audio-worklet.js', import.meta.url), 'utf8');

function runWorklet(sampleRate) {
  const packets = [];
  let Processor;
  class AudioWorkletProcessor {
    constructor() {
      this.port = { postMessage: (message) => packets.push(new Float32Array(message.samples)) };
    }
  }
  const context = vm.createContext({
    AudioWorkletProcessor,
    Float32Array,
    Math,
    sampleRate,
    registerProcessor: (name, processor) => { Processor = processor; },
  });
  vm.runInContext(source, context);
  const processor = new Processor({ processorOptions: { chunkSamples: 6400 } });
  const blockCount = Math.ceil(sampleRate * 2 / 128);
  for (let block = 0; block < blockCount; block++) {
    const input = Float32Array.from({ length: 128 }, (_, index) =>
      0.1 * Math.sin(2 * Math.PI * 400 * (block * 128 + index) / sampleRate));
    const output = [new Float32Array(128).fill(1)];
    processor.process([[input]], [output]);
    assert.ok(output[0].every((sample) => sample === 1), 'capture must not produce audible output');
  }
  return packets.flatMap((packet) => [...packet]);
}

for (const sampleRate of [16000, 44100, 48000]) {
  test(`worklet resamples ${sampleRate} Hz input to 16 kHz mono PCM`, () => {
    const samples = runWorklet(sampleRate);
    assert.ok(samples.length >= 31900 && samples.length <= 32100);
    assert.ok(samples.every(Number.isFinite));
    let error = 0;
    for (let index = 0; index < samples.length; index++) {
      const expected = 0.1 * Math.sin(2 * Math.PI * 400 * index / 16000);
      error = Math.max(error, Math.abs(samples[index] - expected));
    }
    assert.ok(error < 0.0001, `maximum error ${error}`);
  });
}
