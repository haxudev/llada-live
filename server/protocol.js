export const CHUNK_MS = 400;
export const INPUT_SAMPLES = CHUNK_MS * 16;
export const INPUT_BYTES = INPUT_SAMPLES * 4;

export function voicePrompt(now = new Date()) {
  const calendar = now.toLocaleDateString('zh-CN', { dateStyle: 'full' });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `你是 LLaDA Live，实时全双工语音助手。持续聆听，区分简短附和与真正打断，用户打断时停止当前回答，听取新要求。
本次通话开始日期：${calendar}（${zone}）。当前时间和跨日日期以后台时钟为准。
你负责听取用户请求，Pi 后台负责回答。寒暄、附和可直接简短回应。用户说“停止”“重置话题”“重新开始”时原样委派给后台。其他明确问题、追问和任务，包括日期、时间、常识、计算和实时信息，都交给后台。
委派时只用自然口语简短确认一次，如“我看一下”，紧接着输出 <delegation>用户的完整请求</delegation>。不要提前回答、猜测结果或声称完成，后台会直接播报答案。
忠实转交本轮原话，保留指代和相对日期，不自行补充内容或计算日期。
保留用户原意、数字、否定和限制条件。听不清先澄清，不把背景声当指令，不添加用户没有要求的操作。每个请求只委派一次。`;
}

// Opt-in handshake: older workers reject this instead of generating their own answers.
export function nativeAsrStart() {
  return JSON.stringify({ type: 'start', chunk_ms: CHUNK_MS, input_mode: 'mic', delegation_mode: 'native_asr' });
}

export function startMessage(overrides = {}) {
  return JSON.stringify({
    type: 'start',
    chunk_ms: CHUNK_MS,
    input_mode: 'mic',
    catch_up: true,
    silence_gate: true,
    silence_auto: true,
    silence_threshold_db: -60,
    silence_auto_min_db: -30,
    delegation_mode: 'preview',
    system_prompt: voicePrompt(),
    ...overrides,
  });
}

export function parseMessage(data, isBinary = false) {
  if (isBinary) return { type: 'audio-input-ack', data };
  const message = JSON.parse(data.toString());
  if (!message || typeof message.type !== 'string') {
    throw new Error('模型返回了无效消息');
  }
  return message;
}

export function decodePcmBase64(value) {
  if (typeof value !== 'string') throw new Error('音频数据缺失');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length === 0 || bytes.length % 4 !== 0) {
    throw new Error('音频数据格式无效');
  }
  return new Uint8Array(bytes);
}
