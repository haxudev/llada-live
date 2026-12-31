export type CallState = 'idle' | 'waking' | 'ready' | 'active' | 'error';

export interface TranscriptLine {
  id: number;
  text: string;
  speaker: 'user' | 'assistant';
}

export interface AudioPacket {
  type: 'audio';
  speech_id: string;
  epoch: number;
  sample_rate: number;
  samples: number;
  audio_samples_end: number;
  source_audio_seq: number;
  pcm_f32_base64: string;
}

