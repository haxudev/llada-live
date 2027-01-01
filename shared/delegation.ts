import type { AgentTask, Delegation } from './contracts.js';

// The gateway's client example guarantees an id, not a particular instruction field.
export function normalizeDelegation(event: unknown, voiceSessionId: string) {
  if (
    !event ||
    typeof event !== 'object' ||
    !('type' in event) ||
    event.type !== 'session.delegation.created'
  )
    return;
  const d = ('delegation' in event ? event.delegation : null) as Record<string, unknown> | null;
  if (!d || typeof d.id !== 'string' || !d.id.trim() || d.id.length > 256) return;
  const text = [d.instruction, d.instructions, d.task, d.input, d.text].find(
    (v) => typeof v === 'string' && v.trim(),
  );
  const delegation: Delegation = { voiceSessionId, delegationId: d.id };
  return { delegation, instruction: typeof text === 'string' && text.length <= 6000 ? text.trim() : '' };
}
export function localDelegation(task: unknown, session: string) {
  if (!session.startsWith('gx10:') || !task || typeof task !== 'object') return;
  const { status, task_id, goal } = task as Record<string, unknown>;
  if (status !== 'preview' || (typeof task_id !== 'string' && typeof task_id !== 'number')) return;
  const id = String(task_id).trim();
  if (!id || id.length > 256) return;
  return {
    delegation: { voiceSessionId: session, delegationId: id },
    instruction: typeof goal === 'string' && goal.length <= 6000 ? goal.trim() : '',
  };
}
export function voiceResult(task: AgentTask, session: string) {
  if (
    !session || session.startsWith('gx10:') ||
    task.voiceSessionId !== session ||
    !task.delegationId ||
    task.status !== 'completed' ||
    !task.result
  )
    return;
  return {
    type: 'session.thinking.append',
    delegation_id: task.delegationId,
    content: task.result.slice(0, 3500),
  };
}

// Only accept complete recognition results, never previews, deltas or assistant speech.
export function nativeTranscript(event: unknown, session: string) {
  if (!session.startsWith('gx10:asr:') || !event || typeof event !== 'object') return;
  const { type, turn_id, text, asr_ms } = event as Record<string, unknown>;
  if (type !== 'transcript.final' || typeof turn_id !== 'string' || !/^[a-f0-9]{32}$/.test(turn_id) ||
      typeof text !== 'string' || !text.trim() || text.length > 6000) return;
  const delegation: Delegation = { voiceSessionId: session, delegationId: turn_id };
  if (typeof asr_ms === 'number' && Number.isSafeInteger(asr_ms) && asr_ms >= 0) delegation.asrMs = asr_ms;
  return { instruction: text.trim(), delegation };
}

// The full answer stays in the task view. Avoid speaking markup, code, and long links.
export function speechText(text: string) {
  const plain = text.replace(/```[\s\S]*?```/g, '代码见任务详情。')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/https?:\/\/[^\s，。！？]+/g, '链接见任务详情')
    .replace(/^\s*(?:#{1,6}|[-*>])\s+/gm, '').replace(/\*\*|__|`|~~/g, '').trim();
  if (plain.length <= 300) return plain || '回复请查看任务详情。';
  const head = plain.slice(0, 275);
  const end = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'), head.lastIndexOf('\n'));
  return (end > 75 ? head.slice(0, end + 1) : head + '…') + '完整内容请查看任务详情。';
}
