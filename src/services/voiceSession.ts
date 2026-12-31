import { AudioSession } from '../audio.js';
import type { AgentTask, ClientApi } from '../../shared/contracts.js';
import { localDelegation, nativeTranscript, normalizeDelegation, voiceResult } from '../../shared/delegation.js';

declare global {
  interface Window {
    agent: ClientApi;
  }
}
export interface Line {
  speaker: '你' | 'Live' | 'Pi';
  text: string;
}
export type Pending = NonNullable<ReturnType<typeof normalizeDelegation>>;
export type Phase = 'idle' | 'permission' | 'connecting' | 'active' | 'closing';
export type CallInfo = {
  phase: Phase;
  muted: boolean;
  message: string;
  startedAt?: number;
  blocked?: boolean;
  resetting?: boolean;
  promptSource?: string;
  asrMs?: number;
  delegations?: number;
  queuedSpeech?: number;
  playedSpeech?: number;
};
const endpoint = () => `ws://${location.host}/api/live`;
export async function probe() {
  const r = await fetch('/api/health', { signal: AbortSignal.timeout(3500) });
  if (!r.ok || !(await r.json()).ok) throw Error('代理未就绪');
  return new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(endpoint());
    const timer = setTimeout(() => {
      socket.close();
      reject();
    }, 3500);
    socket.onopen = () => socket.send(JSON.stringify({ type: 'probe' }));
    socket.onmessage = ({ data }) => {
      if (JSON.parse(data).type === 'ready') resolve();
      socket.close();
    };
    socket.onerror = () => reject();
    socket.onclose = () => {
      clearTimeout(timer);
      reject();
    };
  });
}
export class VoiceSession {
  private pc?: RTCPeerConnection;
  private events?: RTCDataChannel;
  private socket?: WebSocket;
  private mic?: MediaStreamTrack;
  private audio = new Audio();
  private timeout?: number;
  private iceTimer?: number;
  private sent = false;
  private closed = false;
  private handled = new Set<string>();
  private info: CallInfo = { phase: 'idle', muted: false, message: '' };
  session = '';
  constructor(
    private update: (info: CallInfo) => void,
    private line: (line: Line) => void,
    private delegate: (item: Pending) => void,
  ) {}
  private change(fields: Partial<CallInfo>) {
    this.info = { ...this.info, ...fields };
    this.update(this.info);
  }
  private local?: AudioSession;
  private canSpeak = false;
  private spoken = new Set<string>();
  private pendingSpeech = new Map<string, AgentTask>();
  private barrier = '';
  private native = false;
  private played = new Set<string>();
  syncLocal(tasks: AgentTask[]) {
    if (!this.local || this.closed || this.info.phase !== 'active' || this.info.resetting) return;
    const call = tasks.filter(t => t.voiceSessionId === this.session);
    const boundary = call.findIndex(t => t.supersedes);
    const control = call[boundary];
    if (control && this.barrier !== control.id) {
      this.barrier = control.id;
      this.pendingSpeech.clear();

      if (control.turnKind === 'reset' || control.turnKind === 'replace') {
        this.local.resetPlayback();
        this.change({ resetting: true, message: '正在清理 GX10 上下文，暂时停止收音…' });
        this.timeout = window.setTimeout(() => this.finish('重置超时，请重新通话'), 360000);
        this.socket?.send(JSON.stringify({ type: 'reset_context' }));
        return;
      }
      this.local.interruptPlayback();
      this.socket?.send(JSON.stringify({ type: 'interrupt' }));
    }
    for (const task of call.slice(0, boundary < 0 ? call.length : boundary + 1).reverse()) {
      if (['completed', 'failed'].includes(task.status) && !['interrupt', 'reset', 'replace'].includes(task.turnKind ?? ''))
        this.speakResult(task);
    }
  }
  speakResult(task: AgentTask) {
    if (!this.canSpeak || this.closed || this.socket?.readyState !== WebSocket.OPEN ||
        task.voiceSessionId !== this.session || !task.delegationId ||
        !this.handled.has(task.delegationId) || this.spoken.has(task.id)) return;
    const text = task.result || task.error || '这次任务没有完成。';
    this.socket.send(JSON.stringify({ type: 'agent_result', task_id: task.delegationId,
      text: text.length > 1200 ? text.slice(0, 1180) + '。以上是部分内容。' : text }));
    this.pendingSpeech.set(task.delegationId, task);
    this.spoken.add(task.id);
  }
  private async startLocal(ticket: string) {
    this.session = `gx10:${this.native ? 'asr:' : ''}${crypto.randomUUID()}`;
    const audio = this.local = new AudioSession();
    await audio.start(samples => {
      if (this.info.phase === 'active' && !this.info.resetting && this.socket?.readyState === WebSocket.OPEN) this.socket.send(samples);
    });
    if (this.closed) return audio.stop();
    this.change({ phase: 'connecting' });
    const ws = this.socket = new WebSocket(endpoint());
    this.timeout = window.setTimeout(() => this.finish('本地模型唤醒超时'), 360000);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'local', ticket, mode: this.native ? 'native_asr' : 'preview' }));
    audio.onBlocked = blocked => { if (!this.closed) this.change({ blocked }); };
    audio.onControl = m => {
      if (ws.readyState !== WebSocket.OPEN || this.closed) return;
      ws.send(JSON.stringify(m));
      // Only count a speech after Web Audio actually finishes its first buffer.
      if (m.type === 'playback' && typeof m.speech_id === 'string' && !this.played.has(m.speech_id)) {
        this.played.add(m.speech_id);
        this.change({ playedSpeech: this.played.size });
      }
    };
    ws.onclose = () => this.finish('本地连接已断开');
    ws.onmessage = ({ data }) => {
      if (this.closed) return;
      try {
        const m = JSON.parse(data);
        if (this.info.resetting && !['ready', 'error'].includes(m.type)) return;
        if (m.type === 'agent_result_busy') {
          const task = this.pendingSpeech.get(m.task_id);
          if (task) window.setTimeout(() => {
            if (this.closed || !this.pendingSpeech.has(m.task_id)) return;
            this.spoken.delete(task.id);
            this.speakResult(task);
          }, 1500);
        } else if (m.type === 'agent_result_rejected') {
          if (this.pendingSpeech.delete(m.task_id)) this.change({ message: '播报请求已失效，回复仍可查看' });
        } else if (m.type === 'agent_result_queued') {
          const task = this.pendingSpeech.get(m.task_id);
          if (task) {
            this.change({ queuedSpeech: (this.info.queuedSpeech ?? 0) + 1 });
            window.agent.delivered(task.id);
            this.line({ speaker: 'Pi', text: this.native ? `${task.result || task.error || '未完成'}\n` : `播报已排队 · ${task.model} · ${task.rounds} 轮推理\n` });
          }
          this.pendingSpeech.delete(m.task_id);
          this.change({ message: '' });
        } else if (m.type === 'ready') {
          if (this.native && (m.delegation_mode !== 'native_asr' || m.agent_result !== true))
            return this.finish('GX10 未确认原生 ASR 模式，已停止连接');
          this.canSpeak = m.agent_result === true;
          if (this.info.resetting) this.line({ speaker: 'Pi', text: 'GX10 上下文已重建，可以继续说话。\n' });
          clearTimeout(this.timeout);
          this.change({ phase: 'active', startedAt: this.info.startedAt ?? Date.now(), resetting: false,
            message: this.canSpeak ? '' : 'GX10 尚未启用语音回传', delegations: this.handled.size, queuedSpeech: this.info.queuedSpeech ?? 0,
            promptSource: this.native ? '原生 ASR → Pi' : m.system_prompt?.source === 'custom' ? '委派提示已加载' : '委派提示未确认' });
        } else if (this.native && m.type === 'speech.start') {
          this.change({ message: '正在听…' });
        } else if (this.native && m.type === 'speech.end') {
          this.change({ message: '正在转写…' });
        } else if (this.native && m.type === 'asr.notice') {
          this.change({ message: m.message });
        } else if (this.native && m.type === 'transcript.final' && this.info.phase === 'active') {
          const item = nativeTranscript(m, this.session);
          if (!item || this.handled.has(item.delegation.delegationId)) return;
          this.handled.add(item.delegation.delegationId);
          this.change({ delegations: this.handled.size, asrMs: m.asr_ms, message: '' });
          this.line({ speaker: '你', text: item.instruction + '\n' });
          this.delegate(item);
        } else if (!this.native && m.type === 'task') {
          const item = localDelegation(m.task, this.session);
          if (!item || this.handled.has(item.delegation.delegationId)) return;
          this.handled.add(item.delegation.delegationId);
          this.change({ delegations: this.handled.size });
          this.line({ speaker: 'Pi', text: `收到 GX10 委派：${item.instruction || '等待补充指令'}\n` });
          this.delegate(item);
        } else if (m.type === 'audio_packet') audio.play(m.packet);
        else if (m.type === 'cancel_audio' && Number.isSafeInteger(m.epoch)) audio.cancel(m.epoch);
        else if (!this.native && m.type === 'text' && typeof m.text === 'string') this.line({ speaker: 'Live', text: m.text + (m.turn_eos ? '\n' : '') });
        else if (m.type === 'error') this.finish(m.message || '本地模型错误');
      } catch { console.warn('已跳过异常的 GX10 数据包，通话继续'); }
    };
  }
  async start(local = false, native = false) {
    this.native = local && native;
    this.change({ phase: 'permission' });
    try {
      const ticket = await window.agent.voiceTicket(local);
      if (!ticket || this.closed) return this.finish('');
      if (local) return await this.startLocal(ticket);
      const media = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      if (this.closed) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      const mic = (this.mic = media.getAudioTracks()[0]);
      mic.enabled = false;
      mic.onended = () => this.stop();
      this.change({ phase: 'connecting' });
      const pc = (this.pc = new RTCPeerConnection());
      pc.addTrack(mic, media);
      const events = (this.events = pc.createDataChannel('oai-events'));
      events.onmessage = ({ data }) => {
        if (this.closed) return;
        try {
          const event = JSON.parse(data);
          if (event.type === 'session.closed') {
            this.finish(
              Number.isFinite(event.usage?.seconds)
                ? `通话已结束 · 网关报告 ${event.usage.seconds} 秒`
                : '已结束，未收到最终用量',
            );
            return;
          }
          if (this.info.phase === 'closing') return;
          if (event.type === 'session.started' && this.info.phase === 'connecting') {
            clearTimeout(this.timeout);
            mic.enabled = true;
            this.change({ phase: 'active', startedAt: Date.now() });
          } else if (event.type === 'session.delegation.created' && this.session) {
            const item = normalizeDelegation(event, this.session);
            if (!item) {
              this.change({ message: '委派缺少标识，请通过下方输入框确认任务。' });
              return;
            }
            if (!this.handled.has(item.delegation.delegationId)) {
              this.handled.add(item.delegation.delegationId);
              this.delegate(item);
            }
          } else if (
            ['session.input_transcript.delta', 'session.output_transcript.delta'].includes(event.type) &&
            typeof event.delta === 'string'
          ) {
            this.line({ speaker: event.type.includes('input') ? '你' : 'Live', text: event.delta });
          } else if (event.type === 'error') this.stop('语音模型返回错误');
        } catch {
          this.stop('语音事件无法解析');
        }
      };
      events.onclose = () => this.finish('连接中断，未收到最终用量');
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') this.finish('WebRTC 连接失败，请核对用量');
      };
      pc.ontrack = ({ track }) => {
        if (!this.closed && track.kind === 'audio') {
          this.audio.srcObject = new MediaStream([track]);
          this.play();
        }
      };
      this.timeout = window.setTimeout(() => this.finish('语音连接超时，请核对用量'), 65000);
      await pc.setLocalDescription(await pc.createOffer());
      if (this.closed) return;
      if (pc.iceGatheringState !== 'complete')
        await new Promise<void>((resolve, reject) => {
          this.iceTimer = window.setTimeout(() => reject(Error('ICE')), 10000);
          pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === 'complete') {
              clearTimeout(this.iceTimer);
              resolve();
            }
          };
        });
      if (this.closed) return;
      const socket = (this.socket = new WebSocket(endpoint()));
      socket.onopen = () => {
        if (!this.closed) {
          socket.send(JSON.stringify({ type: 'offer', ticket, sdp: pc.localDescription?.sdp }));
          this.sent = true;
        }
      };
      socket.onmessage = async ({ data }) => {
        try {
          const m = JSON.parse(data);
          if (m.type === 'error') return this.finish(m.message);
          if (m.type !== 'answer' || this.closed) return;
          this.session = m.sessionId;
          await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
        } catch {
          this.finish('无效的语音响应，请核对用量');
        }
      };
      socket.onclose = () => {
        if (!this.session) this.finish('本地信令断开，请核对用量');
      };
    } catch (e) {
      this.finish(
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? '麦克风授权被拒绝，请检查 Windows 麦克风权限'
          : '无法初始化麦克风或 WebRTC 连接',
      );
    }
  }
  play() {
    if (this.local) {
      void this.local.resumePlayback().catch(() => this.change({ blocked: true, message: '请检查音频输出设备' }));
      return;
    }
    void this.audio
      .play()
      .then(() => {
        if (!this.closed) this.change({ blocked: false });
      })
      .catch(() => {
        if (!this.closed) this.change({ blocked: true });
      });
  }
  mute() {
    if (this.local) {
      this.local.setMuted(!this.info.muted);
      return this.change({ muted: !this.info.muted });
    }
    if (this.mic && this.info.phase === 'active') {
      this.mic.enabled = !this.mic.enabled;
      this.change({ muted: !this.mic.enabled });
    }
  }
  deliver(t: AgentTask) {
    const msg = voiceResult(t, this.session);
    if (!msg || this.info.phase !== 'active' || this.events?.readyState !== 'open') return false;
    this.events.send(JSON.stringify(msg));
    window.agent.delivered(t.id);
    return true;
  }
  stop(message = '') {
    if (this.closed || this.info.phase === 'closing') return;
    this.mic?.stop();
    this.audio.pause();
    if (this.events?.readyState !== 'open')
      return this.finish(this.sent ? '已断开，请核对最终用量' : message);
    this.change({ phase: 'closing', message });
    clearTimeout(this.timeout);
    this.events.send(JSON.stringify({ type: 'session.close' }));
    this.timeout = window.setTimeout(() => this.finish('未收到最终时长，请核对用量'), 15000);
  }
  finish(message: string) {
    if (this.closed) return;
    this.closed = true;
    void this.local?.stop();
    clearTimeout(this.timeout);
    clearTimeout(this.iceTimer);
    this.mic?.stop();
    this.events?.close();
    this.pc?.close();
    this.socket?.close();
    this.audio.srcObject = null;
    this.session = '';
    this.update({ phase: 'idle', muted: false, message });
  }
}

