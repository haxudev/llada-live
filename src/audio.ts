import type { AudioPacket } from './types.js';

export class AudioSession {
  private context?: AudioContext;
  private stream?: MediaStream;
  private source?: MediaStreamAudioSourceNode;
  private node?: AudioWorkletNode;
  private gain?: GainNode;
  private nextTime = 0;
  private epoch = 0;
  private received = new Map<string, number>();
  private nodes = new Set<AudioBufferSourceNode>();
  private onAudio?: (samples: ArrayBuffer) => void;
  private muted = false;

  async start(onAudio: (samples: ArrayBuffer) => void) {
    this.onAudio = onAudio;
    if (!window.isSecureContext) throw new Error('麦克风需要 HTTPS 或 localhost 安全上下文');
    this.context = new AudioContext({ latencyHint: 'interactive' });
    await this.context.resume();
    await this.context.audioWorklet.addModule('/audio-worklet.js');
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    if (!this.context) return this.stop();
    this.source = this.context.createMediaStreamSource(this.stream);
    this.gain = this.context.createGain();
    this.gain.gain.value = 0.8;
    this.gain.connect(this.context.destination);
    this.node = new AudioWorkletNode(this.context, 'llada-capture', {
      channelCount: 1,
      channelCountMode: 'explicit',
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { chunkSamples: 6400 },
    });
    this.node.port.onmessage = (event) => {
      if (!(event.data.samples instanceof ArrayBuffer)) return;
      const samples = this.muted ? new ArrayBuffer(event.data.samples.byteLength) : event.data.samples;
      this.onAudio?.(samples);
    };
    this.source.connect(this.node);
  }

  async resumePlayback() {
    if (!this.context || this.context.state === 'closed') return;
    if (this.context.state !== 'running') await this.context.resume();
    this.onBlocked?.(this.context.state !== 'running');
  }

  onBlocked?: (blocked: boolean) => void;

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  interruptPlayback() {
    // The worker increments the epoch for each manual interrupt.
    this.cancel(this.epoch + 1);
  }

  resetPlayback() {
    this.interruptPlayback();
    this.epoch = 0;
  }

  cancel(epoch: number) {
    this.epoch = Math.max(this.epoch, epoch);
    this.received.clear();
    this.nextTime = 0;
    for (const node of this.nodes) {
      try { node.stop(); } catch { /* already stopped */ }
    }
    this.nodes.clear();
  }

  play(packet: AudioPacket) {
    // GX10 also wraps control markers in audio_packet events.
    if (!packet || !Number.isSafeInteger(packet.epoch)) return;
    if (!this.context || !this.gain || packet.epoch < this.epoch) return;
    if (packet.epoch > this.epoch) this.cancel(packet.epoch);
    if (packet.type !== 'audio' || !packet.pcm_f32_base64) return;
    if (this.context.state === 'suspended') {
      this.onBlocked?.(true);
      void this.resumePlayback().catch(() => this.onBlocked?.(true));
    }
    const received = this.received.get(packet.speech_id) || 0;
    if (packet.audio_samples_end <= received) return;
    const binary = atob(packet.pcm_f32_base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    if (!bytes.length || bytes.length % 4) return;
    const samples = new Float32Array(bytes.buffer);
    const buffer = this.context.createBuffer(1, samples.length, packet.sample_rate);
    buffer.copyToChannel(samples, 0);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain);
    const now = this.context.currentTime;
    const start = Math.max(this.nextTime, now + 0.2);
    this.nextTime = start + buffer.duration;
    this.nodes.add(source);
    source.onended = () => {
      if (!this.nodes.delete(source)) return;
      if (packet.epoch === this.epoch) {
        this.sendControl({
          type: 'playback',
          speech_id: packet.speech_id,
          epoch: packet.epoch,
          played_samples: packet.audio_samples_end,
        });
      }
    };
    source.start(start);
    this.received.set(packet.speech_id, packet.audio_samples_end);
  }

  onControl?: (message: Record<string, unknown>) => void;
  private sendControl(message: Record<string, unknown>) {
    this.onControl?.(message);
  }

  async stop() {
    this.cancel(this.epoch + 1);
    if (this.node) this.node.port.onmessage = null;
    this.node?.disconnect();
    this.source?.disconnect();
    this.gain?.disconnect();
    this.node = undefined;
    this.source = undefined;
    this.gain = undefined;
    for (const track of this.stream?.getTracks() || []) track.stop();
    this.stream = undefined;
    if (this.context && this.context.state !== 'closed') await this.context.close();
    this.context = undefined;
    this.onAudio = undefined;
    this.onControl = undefined;
    this.onBlocked = undefined;
    this.muted = false;
  }
}


