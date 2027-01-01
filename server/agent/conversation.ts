import type { AgentTask, TurnKind } from '../../shared/contracts.js';
import type { Message } from '@earendil-works/pi-ai';
import type { modelFor } from './modelRouter.js';

const clean = (s: string) => s.trim().replace(/[。！!？?，,\s]+$/u, '');
const contentTurn = (t: AgentTask) => !['reset', 'interrupt'].includes(t.turnKind ?? '');

// Only transport controls have dedicated semantics. Pi interprets all conversation,
// including repeated sentences. Delivery duplicates are handled by delegationId.
export function planTurn(t: AgentTask, tasks: AgentTask[], replace = false) {
  const topic = tasks.find(x => x.voiceSessionId === t.voiceSessionId)?.topicId;
  const text = clean(t.instruction);
  let kind: TurnKind;
  if (replace) kind = 'replace';
  else if (/^(?:请)?(?:重置(?:当前)?(?:话题|上下文|对话)|忘掉刚才的话题|重新开始|换个话题|换一个话题)$/.test(text)) kind = 'reset';
  else if (/^(?:请)?(?:停|停止|停一下|先停一下|打住|别说了|别查了|先别查了|停止当前任务|取消当前任务|停止播报)$/.test(text)) kind = 'interrupt';
  else kind = topic ? 'follow' : 'new';
  t.turnKind = kind;
  t.supersedes = kind === 'replace' || kind === 'interrupt' || kind === 'reset';
  t.topicId = !topic || kind === 'reset' || kind === 'replace' ? t.id : topic;
  if (kind === 'reset') return '已重置当前话题，长期记忆和历史记录不变。';
  if (kind === 'interrupt') return '已停止当前回复。已执行的操作不会撤销。';
}

export function recentTurns(t: AgentTask, tasks: AgentTask[]) {
  if (!t.topicId) return [];
  return tasks.slice(tasks.indexOf(t) + 1).filter(x => x.voiceSessionId === t.voiceSessionId &&
    x.topicId === t.topicId && contentTurn(x) && !x.backchannel && x.status === 'completed' && x.result).slice(0, 6);
}

export function dialogue(t: AgentTask, tasks: AgentTask[], model: ReturnType<typeof modelFor>): Message[] {
  const recent = recentTurns(t, tasks).reverse();
  // Multiple unverified answers may have repeated the same claim before a challenge.
  const disputedAt = recent.findLastIndex(x => x.review);
  return recent.flatMap((x, index): Message[] => [
    { role: 'user', content: [x.instruction, ...x.additions].join('\n').slice(0, 1200), timestamp: x.createdAt },
    { role: 'assistant', content: [{type:'text', text: x.review || (index < disputedAt && (!x.evidence || x.evidence === 'model_only'))
      ? '（先前未确认的答复已移出上下文。）' : x.result!.slice(0,1200)}], timestamp: x.updatedAt,
      api: model.api, provider: model.provider, model: model.id, stopReason: 'stop',
      usage: { input:0, output:0, cacheRead:0, cacheWrite:0, totalTokens:0,
        cost: {input:0, output:0, cacheRead:0, cacheWrite:0, total:0} } },
  ]);
}
