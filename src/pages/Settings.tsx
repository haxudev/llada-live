import { useState } from 'react';
import {
  Brain,
  Check,
  ChevronRight,
  Cpu,
  FileText,
  FolderOpen,
  ImagePlus,
  Monitor,
  Plus,
  Plug,
  Trash2,
  X,
} from 'lucide-react';
import { desktopApps, imageModels, models, voiceModels, type Snapshot, type Service, type Command, type ImageModel, type VoiceModel } from '../../shared/contracts';
export type Act = (command: Command) => Promise<string | undefined>;
type Props = { data: Snapshot; act: Act };
export function Models({ data, act }: Props) {
  return (
    <>
      <section className="card modelRoute">
        <h3><Cpu /> 本地语音 · Pi Agent</h3>
        <p>GX10 负责听和说。下列模型负责处理新任务，云端请求会先确认费用和发送内容。</p>
        <label>日常对话<select value={data.voiceModel} onChange={e => void act({ type: 'voiceModel', model: e.target.value as VoiceModel })}>
          {voiceModels.map(m => <option key={m}>{m}</option>)}
        </select></label>
        <label>复杂任务<select value={data.complexModel ?? 'off'} onChange={e => void act({ type: 'complexModel', model: e.target.value as VoiceModel | 'off' })}>
          <option value="off">沿用日常对话</option>
          {voiceModels.map(m => <option key={m}>{m}</option>)}
        </select></label>
        <small>可为明确要求深度研究、对比分析、制定方案等任务指定单独模型。不会静默重试或升级。</small>
      </section>
      <h3>文字任务与云端语音委派</h3>
      {models.map((m, i) => (
        <button
          className={'card model row ' + (m === data.model ? 'selected' : '')}
          key={m}
          onClick={() => void act({ type: 'model', model: m })}
        >
          <Cpu />
          <div>
            <b>{m === 'local-demo' ? '本地演练' : m}</b>
            <p>
              {
                [
                  '通用推理与工具调用',
                  '复杂规划 · 需更高用量预算',
                  '轻量分类与文本摘要',
                  '仅查询本机时间以验证 Pi 工具循环，不联网、不执行输入内容',
                  '默认 · GX10 本地 · Pi + Mistral 5 Nano · 工具自主执行',
                ][i]
              }
            </p>
          </div>
          {data.model === m && <Check className="push" />}
        </button>
      ))}
      <p>模型与工具协议以实际网关为准。计费任务会在首次请求前确认；未报告的费用不作估算。</p>
    </>
  );
}
export function Memories({ data, act }: Props) {
  const [value, setValue] = useState('');
  return (
    <>
      <p>仅保存你主动添加的偏好和事实。最新 20 条（最多 8000 字符）会在启动任务时预览。</p>
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (value.trim()) {
            await act({ type: 'remember', text: value });
            setValue('');
          }
        }}
      >
        <input
          placeholder="例如：报告优先使用简体中文"
          required
          maxLength={1000}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button className="primary">
          <Plus />
          保存
        </button>
      </form>
      {data.memories.map((m) => (
        <div className="card row" key={m.id}>
          <Brain />
          {m.text}
          <button
            className="plain push"
            aria-label="删除记忆"
            onClick={() => {
              if (confirm('从本地删除此条记忆？')) void act({ type: 'forget', id: m.id });
            }}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      {!data.memories.length && <p className="nothing">还没有保存的记忆</p>}
    </>
  );
}
export function Tools({ data, act }: Props) {
  const win = data.services.find((s) => s.id === 'windows')!;
  return (
    <>
      <p>目录和桌面授权仅在本次运行期间有效。只启用可信工具。付费生图需逐张确认。</p>
      <section className="card modelRoute">
        <h3><ImagePlus /> MAI 生图</h3>
        <p>试试“帮我做一张羊年新年贺卡”。每次生成一张 768 × 768 的图片，确认提示词和计费后才会发送。可在任务详情中查看和定位文件。</p>
        <label>生图模型<select value={data.imageModel} onChange={e => void act({ type: 'imageModel', model: e.target.value as ImageModel })}>
          {imageModels.map(m => <option key={m}>{m}</option>)}
        </select></label>
      </section>
      <section className="card">
        <h3>
          <FolderOpen />
          本地文件
        </h3>
        <p>列出目录、搜索文件和内容、读取文本与属性；创建、覆盖或移动报告。</p>
        <div className="row wrap">
          <button className="secondary" onClick={() => void act({ type: 'chooseRoot' })}>
            {data.root ? '更换目录' : '授权目录'}
          </button>
          <small>{data.root || '尚未选择工作目录'}</small>
          {data.root && (
            <button className="plain" title="撤销授权" onClick={() => void act({ type: 'clearRoot' })}>
              <X />
            </button>
          )}
        </div>
      </section>
      <section className="card">
        <h3>
          <Monitor />
          Windows 桌面
        </h3>
        <p>先连接内置 MCP，再逐个授权应用。仅访问已授权应用的可见控件，不采集截图。</p>
        <Connect s={win} act={act} />
        {desktopApps.map((app) => (
          <label className="check" key={app}>
            <input
              type="checkbox"
              disabled={win.state !== 'ready'}
              checked={data.desktopApps.includes(app)}
              onChange={(e) => void act({ type: 'authorizeApp', app, enabled: e.target.checked })}
            />
            {app}
          </label>
        ))}
      </section>
      <section className="card">
        <h3>
          <FileText />
          系统时间
        </h3>
        <p>可用 · 本地只读工具，不需要额外授权。</p>
      </section>
    </>
  );
}
function Connect({ s, act }: { s: Service; act: Act }) {
  const off = s.state === 'off' || s.state === 'error';
  return (
    <button
      className="secondary"
      onClick={() => void act({ type: off ? 'connect' : 'disconnect', id: s.id })}
    >
      {s.state === 'error' ? '重新连接' : off ? '连接' : s.state === 'connecting' ? '取消连接' : '断开'}
    </button>
  );
}
export function Services({ data, act }: Props) {
  const [adding, toggle] = useState(false);
  const [type, setType] = useState<'stdio' | 'http'>('stdio');
  return (
    <>
      <div className="row">
        <p>只连接你信任的服务。外部工具默认关闭，启用后供新任务使用。</p>
        <button className="primary push" onClick={() => toggle(!adding)}>
          {adding ? <X /> : <Plus />}
          {adding ? '取消' : '添加服务'}
        </button>
      </div>
      {adding && (
        <form
          className="card form"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const created = await act({
              type: 'register',
              config: {
                type,
                name: String(f.get('name')),
                target: String(f.get('target')),
                args: type === 'stdio' ? String(f.get('args')).split(/\r?\n/).filter(Boolean) : [],
              },
            });
            if (created) toggle(false);
          }}
        >
          <input name="name" maxLength={48} placeholder="服务名称" required />
          <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="stdio">本地 · Stdio</option>
            <option value="http">远程 · Streamable HTTP</option>
          </select>
          <input
            key={type}
            name="target"
            placeholder={
              type === 'stdio'
                ? '可信程序的绝对路径，如 C:\\Program Files\\nodejs\\node.exe'
                : 'https://example.com/mcp'
            }
            required
          />
          {type === 'stdio' && (
            <textarea name="args" rows={3} placeholder="参数，每行一项（如 MCP 服务脚本路径）" />
          )}
          <small>配置会保存在本机，请勿填写密钥、令牌或密码。</small>
          <button className="primary">保存配置</button>
        </form>
      )}
      {data.services.map((s) => (
        <section className="card" key={s.id}>
          <div className="row">
            <Plug />
            <b>{s.name}</b>
            <small>
              {{ ready: '已连接', off: '未连接', connecting: '连接中', error: '连接失败' }[s.state]}
            </small>
            <div className="push row">
              <Connect s={s} act={act} />
              {s.id !== 'windows' && s.id !== 'nuc' && (
                <button
                  className="plain"
                  title="移除服务"
                  onClick={() => {
                    if (confirm('断开并移除该服务？')) void act({ type: 'remove', id: s.id });
                  }}
                >
                  <Trash2 />
                </button>
              )}
            </div>
          </div>
          <p>{s.target}</p>
          {s.id === 'windows' && <small>还需在「工具中心」授权具体应用。</small>}
          {s.tools.length > 0 && (
            <details>
              <summary>
                <ChevronRight />
                工具清单 · {s.tools.filter((t) => t.enabled).length} / {s.tools.length}
              </summary>
              {s.tools.map((t) => (
                <label className="check" key={t.name} title={t.description}>
                  <input
                    type="checkbox"
                    checked={t.enabled}
                    onChange={(e) =>
                      void act({ type: 'toggle', id: s.id, tool: t.name, enabled: e.target.checked })
                    }
                  />
                  {t.name}
                </label>
              ))}
            </details>
          )}
        </section>
      ))}
    </>
  );
}
