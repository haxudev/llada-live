import type { Ask } from '../security/permissionGate.js';
export interface ToolContext {
  ask: Ask;
  signal: AbortSignal;
  verifyAccess: () => void;
}
export interface Output {
  text: string;
  source?: string;
  public?: boolean;
}
export interface Tool {
  name: string;
  label: string;
  description: string;
  parameters: object;
  run(args: Record<string, unknown>, context: ToolContext): Promise<Output>;
}
export function check(ctx: ToolContext) {
  ctx.signal.throwIfAborted();
  ctx.verifyAccess();
}
export const refused: Output = { text: '用户拒绝了本次操作。不得重试。', public: true };
export const clock: Tool = {
  name: 'current_time',
  label: '查询时间',
  description: 'Get local time.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  async run() {
    return { text: new Date().toLocaleString('zh-CN'), public: true };
  },
};
