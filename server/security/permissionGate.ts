import { randomUUID } from 'node:crypto';
import type { Approval } from '../../shared/contracts.js';

export type Ask = (request: Omit<Approval, 'taskId' | 'id'>) => Promise<boolean>;
export class Gate {
  private pending = new Map<string, { item: Approval; finish: (allow: boolean) => void }>();
  list() {
    return Array.from(this.pending.values(), (p) => p.item);
  }
  request(taskId: string, request: Parameters<Ask>[0], signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted();
    const item = { ...request, taskId, id: randomUUID() };
    return new Promise((resolve) => {
      const abort = () => finish(false);
      const finish = (allow: boolean) => {
        signal.removeEventListener('abort', abort);
        this.pending.delete(item.id);
        resolve(allow && !signal.aborted);
      };
      this.pending.set(item.id, { item, finish });
      signal.addEventListener('abort', abort, { once: true });
    });
  }
  decide(id: string, allow: boolean) {
    const p = this.pending.get(id);
    if (!p) throw new Error('该审批已失效');
    p.finish(allow);
  }
}
