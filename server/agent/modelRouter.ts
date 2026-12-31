import { createAssistantMessageEventStream, type AssistantMessage, type Model } from '@earendil-works/pi-ai';
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import type { ModelId } from '../../shared/contracts.js';
import { gatewayUrl, loadLiveConfig } from '../liveConfig.js';

const gx10 = 'http://192.168.20.20/v1';
async function gxConfig(signal?: AbortSignal) {
  let apiKey = process.env.GX10_API_KEY;
  if (!apiKey) {
    const timeout = AbortSignal.timeout(6000);
    const res = await fetch('http://192.168.20.50:8088/model-serve/MODEL_SERVE.yaml', {
      redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) throw Error('无法读取 GX10 配置');
    const section = (await res.text()).split(/^  gx10:\s*$/m)[1]?.split(/^  \S/m)[0];
    const lan = section?.split(/^    lan_gateway:\s*$/m)[1]?.split(/^    \S/m)[0];
    apiKey = lan?.match(/^      api_key: (\S+)/m)?.[1];
  }
  if (!apiKey) throw Error('缺少 GX10 网关配置');
  return { apiKey, baseUrl: gx10 };
}
const costs = {
  'mistral-5-nano': [0, 0, 0],
  'gpt-61-terra': [2, 0.2, 7.5],
  'gpt-63-astra': [16, 0.8, 60],
  'gpt-6-luna': [0.2, 0.02, 0.75],
  'local-demo': [0, 0, 0],
};
export function modelFor(id: ModelId): Model<'openai-completions'> {
  const [input, cacheRead, output] = costs[id];
  return {
    id,
    name: id,
    api: 'openai-completions',
    provider: 'llada',
    baseUrl: id === 'local-demo' ? 'local' : id === 'mistral-5-nano' ? gx10 : gatewayUrl(),
    input: ['text'],
    reasoning: false,
    contextWindow: 64000,
    maxTokens: 4096,
    cost: { input, cacheRead, output, cacheWrite: 0 },
    compat: { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false },
  };
}
export function gatewayStream(model: ReturnType<typeof modelFor>, getConfig = loadLiveConfig): StreamFn {
  return async (_model, context, options) => {
    const { apiKey, baseUrl } = model.id === 'mistral-5-nano' ? await gxConfig(options?.signal) : await getConfig({ signal: options?.signal });
    if (baseUrl !== model.baseUrl) throw Error('网关不匹配');
    options?.signal?.throwIfAborted();
    return streamSimple(model, context, {
      ...options,
      apiKey,
      maxRetries: 0,
      timeoutMs: 90000,
      fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }),
      cacheRetention: 'none',
    });
  };
}

// A deliberately small offline diagnostic. It still exercises Pi's real tool loop.
export const diagnosticStream: StreamFn = (model, context) => {
  const s = createAssistantMessageEventStream();
  const last = context.messages.at(-1);
  const time = last?.role === 'toolResult' ? last.content.find((c) => c.type === 'text')?.text : undefined;
  const reason = time ? 'stop' : 'toolUse';
  const msg: AssistantMessage = {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    content: time
      ? [
          {
            type: 'text',
            text: `本地演练通过。系统时间：${time}。本次仅测试任务调度与工具调用，不会处理真实指令。`,
          },
        ]
      : [{ type: 'toolCall', name: 'current_time', arguments: {}, id: 'local-clock' }],
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: reason,
    timestamp: Date.now(),
  };
  s.push({ type: 'start', partial: { ...msg, content: [] } });
  s.push({ type: 'done', reason, message: msg });
  return s;
};
