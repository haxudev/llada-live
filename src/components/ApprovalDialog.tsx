import { useEffect, useRef } from 'react';
import { X, ShieldCheck } from 'lucide-react';
import type { Approval } from '../../shared/contracts';
export function ApprovalDialog({
  item,
  task,
  resolve,
  later,
}: {
  later: () => void;
  item: Approval;
  task: string;
  resolve: (ok: boolean) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, [item.id]);
  return (
    <dialog
      className="approval"
      ref={modal}
      onCancel={(e) => {
        e.preventDefault();
        resolve(false);
      }}
    >
      <div className="row">
        <ShieldCheck size={22} />
        <h2>{item.title}</h2>
        <button className="plain push" aria-label="拒绝并关闭" onClick={() => resolve(false)}>
          <X />
        </button>
      </div>
      <p className="clamp">任务：{task}</p>
      <p className="dest">{item.target}</p>
      <pre tabIndex={0}>{item.preview || '（空文本）'}</pre>
      <p>
        {
          {
            model: '授权仅适用于本任务的模型调用和你手动追加的指令。工具返回的资料将另行确认。',
            data: '仅授权以上内容在本任务后续模型上下文中使用。',
            operation: '请核对目标和内容。操作可能改变文件、应用或外部系统。',
            voice: '将以上摘要发送至当前语音会话，可能被语音播报。',
          }[item.kind]
        }
      </p>
      <div className="row end">
        <button className="plain" onClick={later}>
          稍后处理
        </button>
        <button autoFocus className="secondary" onClick={() => resolve(false)}>
          拒绝
        </button>
        <button className="primary" onClick={() => resolve(true)}>
          允许本次{item.kind === 'operation' ? '操作' : '发送'}
        </button>
      </div>
    </dialog>
  );
}
