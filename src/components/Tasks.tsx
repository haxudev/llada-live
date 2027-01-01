import { useState } from 'react';
import {
  ArrowUpRight,
  ChevronRight,
  ClipboardList,
  Clock3,
  Folder,
  Monitor,
  Plug,
  Settings2,
  X,
  Check,
  Wrench,
  ShieldCheck,
  Ban,
  Info,
} from 'lucide-react';
import { evidenceLabels, finished, taskStates, type AgentTask, type Snapshot } from '../../shared/contracts';
import type { Act } from '../pages/Settings';
export function State({ t }: { t: AgentTask }) {
  return <span className={'status ' + t.status}>{taskStates[t.status]}</span>;
}
export function basis(t: AgentTask) {
  if (t.review) return t.review === 'disputed' ? '已被质疑' : '已被后续核算替代';
  if (t.backchannel) return '简短附和';
  if (!finished.includes(t.status)) return t.progress;
  if (t.imageState === 'submitted') return '生图请求已提交，请核对用量';
  if (t.status !== 'completed') return t.progress;
  return t.evidence ? evidenceLabels[t.evidence] : t.progress;
}
export function TaskRow({ t, open }: { t: AgentTask; open: () => void }) {
  return (
    <button className="taskrow" onClick={open}>
      <div className="row">
        <State t={t} />
        <small>
          {new Date(t.createdAt).toLocaleString('zh-CN', {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </small>
        <ChevronRight className="push" />
      </div>
      <b className="clamp">{t.instruction}</b>
      <small className="clamp">{basis(t)}</small>
    </button>
  );
}
export function TaskDetail({
  t,
  act,
  back,
  copy,
}: {
  t: AgentTask;
  act: Act;
  back: () => void;
  copy: (v: string) => void;
}) {
  const [input, setInput] = useState('');
  return (
    <section className="detail">
      <div className="row">
        <button className="plain" onClick={back}>
          ‹ 返回
        </button>
        <State t={t} />
        <small className="push">{t.model}</small>
      </div>
      <h2>{t.instruction}</h2>
      {t.additions.map((a, i) => (
        <p key={i}>补充：{a}</p>
      ))}
      <small>
        {t.rounds} / 20 轮 · {t.tokens.toLocaleString()} tokens ·{' '}
        {t.cost != null
          ? `已报告 $${t.cost.toFixed(5)}`
          : t.model === 'local-demo'
            ? '本地演练'
            : '费用未报告'}
      </small>
      <div className="row wrap basis">
        <b>{basis(t)}</b>
        {t.asrMs != null && <small>转写 {t.asrMs} ms</small>}
        {finished.includes(t.status) && <small>任务 {((t.updatedAt - t.createdAt) / 1000).toFixed(1)} 秒（含等待）</small>}
        {t.queuedAt && <small>播报入队 +{t.queuedAt - t.updatedAt} ms</small>}
      </div>
      {t.image && <figure className="generated">
        <img src={`/generated/${t.id}.png`} alt="MAI 生成的图片，若已移动或删除请检查本地文件" />
        <figcaption className="row wrap"><small>{t.imageModel} · {t.image.width} × {t.image.height} · 生图另计费</small>
          <button className="secondary push" onClick={() => void act({ type: 'showImage', id: t.id })}><Folder /> 在文件夹中显示</button>
        </figcaption>
      </figure>}
      {(t.result || t.partial || t.error) && <div className="answer">{t.result || t.error || t.partial}</div>}
      {t.references.length > 0 && <p>引用：{t.references.join('、')}</p>}
      {t.result && (
        <button className="secondary" onClick={() => copy(t.result!)}>
          用结果创建新任务 <ArrowUpRight />
        </button>
      )}
      {!finished.includes(t.status) && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (input.trim()) {
              void act({ type: 'append', id: t.id, text: input });
              setInput('');
            }
          }}
        >
          <input
            maxLength={6000}
            placeholder="追加指令到本任务"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button className="primary">追加</button>
          <button type="button" className="secondary" onClick={() => void act({ type: 'cancel', id: t.id })}>
            <X />
            取消任务
          </button>
        </form>
      )}
      {t.status === 'interrupted' && (
        <button
          className="primary"
          onClick={() => {
            if (confirm('已执行的操作可能生效。核对后从指令和步骤恢复并重新规划？'))
              void act({ type: 'resume', id: t.id });
          }}
        >
          核对后恢复
        </button>
      )}
      <h3>执行记录</h3>
      {t.steps.map((step, i) => {
        const Icon = { info: Info, tool: Wrench, approval: ShieldCheck, denied: Ban }[step.kind];
        return (
          <div className="step row" key={i}>
            {i === t.steps.length - 1 && t.status === 'completed' ? <Check /> : <Icon />}
            <span>{step.title}</span>
            {step.elapsedMs != null && <small>{step.elapsedMs} ms</small>}
            <small className="push">{new Date(step.at).toLocaleTimeString('zh-CN', { hour12: false })}</small>
          </div>
        );
      })}
    </section>
  );
}
export function Rail({
  data,
  open,
  go,
}: {
  data: Snapshot;
  open: (id: string) => void;
  go: (v: string) => void;
}) {
  const current = data.tasks.filter((t) => !finished.includes(t.status));
  const list = current.length ? current : data.tasks.slice(0, 2);
  const win = data.services[0];
  const total = data.services.slice(1).filter((s) => s.state === 'ready').length;
  return (
    <aside className="rail">
      <div className="railTasks">
        <div className="row">
          <h3>任务进度</h3>
          <span className="count">{current.length}</span>
          <button className="plain push" onClick={() => go('后台任务')} title="查看全部任务">
            <ArrowUpRight />
          </button>
        </div>
        {list.length ? (
          list.map((t) => <TaskRow t={t} open={() => open(t.id)} key={t.id} />)
        ) : (
          <div className="empty">
            <div className="emptyIcon">
              <ClipboardList size={29} strokeWidth={1.5} />
              <Clock3 size={18} />
            </div>
            <b>暂无运行中的任务</b>
            <p>任务进度会实时显示在这里</p>
          </div>
        )}
      </div>
      <div className="railTools">
        <div className="row">
          <h3>工具连接</h3>
          <button className="plain push" title="管理工具" onClick={() => go('工具中心')}>
            <Settings2 />
          </button>
        </div>
        {[
          [Folder, '本地文件', data.root ? '已授权' : '待授权', !!data.root, '工具中心'],
          [
            Monitor,
            'Windows 桌面',
            win.state === 'ready' ? (data.desktopApps.length ? '已授权' : '待授权') : '未连接',
            win.state === 'ready' && !!data.desktopApps.length,
            '工具中心',
          ],
          [Plug, 'MCP 服务', `${total} 已连接`, !!total, 'MCP 服务'],
        ].map(([Icon, label, status, on, page]) => {
          const Symbol = Icon as typeof Folder;
          return (
            <button className="toolLink row" onClick={() => go(String(page))} key={String(label)}>
              <Symbol />
              <span>{String(label)}</span>
              <small className={'push ' + (on ? 'teal' : '')}>{String(status)}</small>
              <ChevronRight size={14} />
            </button>
          );
        })}
      </div>
    </aside>
  );
}
