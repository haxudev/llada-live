import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  ArrowUp,
  Brain,
  ClipboardList,
  History,
  Boxes,
  Plug,
  SlidersHorizontal,
  Phone,
  PhoneOff,
  MicOff,
  Mic,
  ChevronDown,
  CircleCheck,
  FileSearch,
  ListChecks,
  NotebookPen,
  ImagePlus,
  Plus,
  X,
  Bell,
  Radio,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { finished, type Approval, type Snapshot } from '../shared/contracts';
import { voiceResult } from '../shared/delegation';
import { VoiceSession, probe, type CallInfo, type Line, type Pending } from './services/voiceSession';
import { Memories, Models, Services, Tools, type Act } from './pages/Settings';
import { ApprovalDialog } from './components/ApprovalDialog';
import { basis, Rail, TaskDetail, TaskRow } from './components/Tasks';
import Wave from './components/Wave';

const nav = [
  ['语音助手', AudioLines],
  ['后台任务', ClipboardList],
  ['历史记录', History],
  ['记忆管理', Brain],
  ['工具中心', Boxes],
  ['MCP 服务', Plug],
  ['模型设置', SlidersHorizontal],
] as const;
const shortcuts = [
  ['MAI 生图', ImagePlus, '请生成一张羊年新年贺卡，红金配色，剪纸风格，题字「新春大吉」。'],
  ['分析文件', FileSearch, '请分析授权目录下的 README.md，总结主要功能并标明引用。'],
  ['查询待办', ListChecks, '通过已授权的 MCP 工具查询今天的待办事项，按优先级整理。'],
  ['记事本草稿', NotebookPen, '在记事本新建空白草稿并写入以下内容，不要保存：'],
] as const;
const format = (s: number) =>
  `${Math.floor(s / 60)
    .toString()
    .padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;
export default function App() {
  const [data, setData] = useState<Snapshot>();
  const [page, setPage] = useState('语音助手');
  const [selected, select] = useState('');
  const [edit, setEdit] = useState<{ id: string; text: string }>();
  const [draft, setDraft] = useState('');
  const [notice, tell] = useState('');
  const [ready, setReady] = useState(false);
  const [call, setCall] = useState<CallInfo>({ phase: 'idle', muted: false, message: '' });
  const [engine, setEngine] = useState('native_asr');
  const localVoice = engine !== 'cloud';
  const native = engine === 'native_asr';
  const [lines, setLines] = useState<Line[]>([]);
  const [seconds, tick] = useState(0);
  const [pending, setPending] = useState<Pending[]>([]);
  const [reply, setReply] = useState<string[]>([]);
  const [deferred, defer] = useState('');
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const captions = useRef<HTMLDivElement>(null);
  const voice = useRef<VoiceSession | null>(null);
  const refresh = () => {
    setReady(false);
    void probe().then(
      () => setReady(true),
      () => tell('本地会话代理未就绪，请点击右上角重试。'),
    );
  };
  useEffect(() => {
    if (!window.agent) {
      tell('请从 Electron 桌面应用启动。');
      return;
    }
    const off = window.agent.subscribe(setData);
    const offHangup = window.agent.onHangup(() => voice.current?.stop());
    void window.agent.snapshot().then(setData);
    refresh();
    const end = () => {
      voice.current?.stop();
      voice.current?.finish('');
    };
    window.addEventListener('pagehide', end);
    return () => {
      offHangup();
      off();
      window.removeEventListener('pagehide', end);
      end();
    };
  }, []);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => tell(''), 5500);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  useEffect(() => {
    if (captions.current) captions.current.scrollTop = captions.current.scrollHeight;
  }, [lines, page]);
  useEffect(() => {
    if (!call.startedAt) return;
    const start = call.startedAt;
    const timer = setInterval(() => tick(Math.floor((Date.now() - start) / 1000)), 500);
    return () => clearInterval(timer);
  }, [call.startedAt]);
  const act: Act = useCallback(async (command) => {
    try {
      return await window.agent.act(command);
    } catch (e) {
      tell(e instanceof Error ? e.message.split('Error: ').at(-1)! : '请求失败');
    }
  }, []);
  const go = (v: string) => {
    setPage(v);
    select('');
  };
  const open = (id: string) => {
    setPage('后台任务');
    select(id);
  };
  const fill = (text: string) => {
    go('语音助手');
    setDraft(text.slice(0, 6000));
    requestAnimationFrame(() => input.current?.focus());
  };
  const busy = call.phase !== 'idle';
  const active = call.phase === 'active';
  useEffect(() => {
    if (!active || !localVoice) return;
    voice.current?.syncLocal(data?.tasks ?? []);
  }, [active, localVoice, data, call.resetting]);
  const control = (instruction: '重置话题' | '停止') => {
    if (!voice.current?.session || call.resetting) return;
    setEdit(undefined);
    setPending([]);
    void act({ type: 'submit', instruction, delegation: {
      voiceSessionId: voice.current.session, delegationId: `control:${crypto.randomUUID()}`,
    }});
  };
  const start = () => {
    if (busy) {
      voice.current?.stop();
      return;
    }
    tick(0);
    setLines([]);
    setPending([]);
    setReply([]);
    const current = (voice.current = new VoiceSession(
      (info) => {
        setCall(info);
        window.agent.voiceState(info.phase !== 'idle');
        if (info.phase === 'idle' || info.resetting) {
          setEdit(undefined);
          setPending([]);
          setReply([]);
        }
      },
      (line) =>
        setLines((prev) => {
          const last = prev.at(-1);
          return last?.speaker === line.speaker
            ? [...prev.slice(0, -1), { ...line, text: last.text + line.text }]
            : [...prev, line];
        }),
      (item) => {
        if (item.instruction) void act({ type: 'submit', ...item });
        else {
          setPending((list) => [...list, item]);
          tell('请在输入框中填写并确认语音委派内容。');
        }
      },
    ));
    void current.start(localVoice, native);
  };
  const submit = async () => {
    if (!draft.trim() || sending) return;
    setSending(true);
    const id = await act({ type: 'submit', instruction: draft.trim(), delegation: pending[0]?.delegation });
    setSending(false);
    if (id) {
      setDraft('');
      if (pending.length) setPending((p) => p.slice(1));
      if (!busy) open(id);
      else tell('任务已进入后台');
    }
  };
  if (!data) return <main className="loading">{notice || '正在启动 LLaDA Live…'}</main>;
  const current = data.tasks.filter((t) => !finished.includes(t.status));
  const list = page === '历史记录' ? data.tasks.filter((t) => finished.includes(t.status)) : data.tasks;
  const task = data.tasks.find((t) => t.id === selected);
  const liveTask = localVoice && active && data.tasks.find(t => t.voiceSessionId === voice.current?.session);
  const editable = liveTask && data.tasks.find(t => t.voiceSessionId === liveTask.voiceSessionId &&
    t.topicId === liveTask.topicId && !['reset','interrupt'].includes(t.turnKind ?? ''));
  const searchReady = data.services.some(s => s.id === 'nuc' && s.state === 'ready' && s.tools.some(t => t.enabled));
  const playback =
    active && data.tasks.find((t) => voiceResult(t, voice.current?.session ?? '') && !reply.includes(t.id));
  const approval: Approval | undefined =
    data.approvals[0] ??
    (playback
      ? {
          id: `voice:${playback.id}`,
          taskId: playback.id,
          kind: 'voice',
          target: 'gpt-live-1.2 · 当前会话',
          title: '回传任务结果',
          preview: playback.result!.slice(0, 3500),
        }
      : undefined);
  const resolve = (allow: boolean) => {
    if (!approval) return;
    if (approval.kind === 'voice' && playback) {
      setReply((prev) => [...prev, playback.id]);
      if (allow) voice.current?.deliver(playback);
    } else void act({ type: 'decide', id: approval.id, allow });
  };
  const title = {
    idle: '今天想完成什么？',
    permission: '等待麦克风授权',
    connecting: '正在连接语音…',
    active: call.muted ? '麦克风已静音' : '我在听，请说',
    closing: '正在结束通话…',
  }[call.phase];
  const navItem = ([name, Icon]: (typeof nav)[number]) => (
    <button key={name} className={page === name ? 'nav active' : 'nav'} onClick={() => go(name)}>
      <Icon />
      {name}
      {name === '后台任务' && current.length > 0 && <span className="push count">{current.length}</span>}
    </button>
  );

  return (
    <div className="workspace">
      <nav>
        <div className="brand">
          <span>
            <AudioLines size={23} strokeWidth={2.5} />
          </span>
          LLaDA <strong>Live</strong>
        </div>
        <button className="new" onClick={() => fill('')}>
          <Plus size={18} />
          新建任务
        </button>
        <small className="section">工作空间</small>
        {nav.slice(0, 4).map(navItem)}
        <small className="section">扩展</small>
        {nav.slice(4, 6).map(navItem)}
        <div className="bottom">
          {navItem(nav[6])}
          <div className="private row">
            <ShieldCheck size={15} />
            Pi Agent · V3
          </div>
        </div>
      </nav>
      <header>
        <h2>{page}</h2>
        {busy && page !== '语音助手' && (
          <button className="chip" onClick={() => go('语音助手')}>
            <Radio />
            {format(seconds)} · 返回通话
          </button>
        )}
        {approval && deferred === approval.id && (
          <button className="chip" onClick={() => defer('')}>
            <ShieldCheck />
            待确认
          </button>
        )}
        <button
          className={'connection push ' + (ready ? '' : 'down')}
          onClick={refresh}
          title="重新检查本地代理与信令"
        >
          {ready ? <i /> : <WifiOff size={16} />}
          {ready ? '本地服务在线' : '检查连接'}
        </button>
        <button
          className="plain bell"
          title="待确认事项"
          onClick={() => (approval ? defer('') : tell('没有待确认事项'))}
        >
          <Bell />
          {approval && <i />}
        </button>
      </header>
      <main>
        {page === '语音助手' ? (
          <>
            <section className={'voice ' + (busy || lines.length ? 'talking' : '')}>
              <div className="hero">
                <span className="liveBadge">
                  <AudioLines size={16} />
                  <select aria-label="语音模型" disabled={busy} value={engine} onChange={e => setEngine(e.target.value)}>
                    <option value="native_asr">LLaDA 原生 ASR · Pi 直连</option>
                    <option value="cloud">GPT Live 1.2</option>
                    <option value="gx10">LLaDA Live · 旧版委派</option>
                  </select>
                </span>
                <h1>{title}</h1>
                {!busy && !lines.length && <p>直接与我对话，或输入任务交给后台执行</p>}
                <Wave active={active} muted={call.muted} />
                <div className="row center">
                  {active && (
                    <button className="secondary" onClick={() => voice.current?.mute()}>
                      {call.muted ? <Mic /> : <MicOff />}
                      {call.muted ? '取消静音' : '静音'}
                    </button>
                  )}
                  <button
                    className={busy ? 'call stop' : 'call'}
                    disabled={(!ready && !busy) || call.phase === 'closing'}
                    onClick={start}
                  >
                    {busy ? <PhoneOff /> : <Phone />}
                    {active ? `结束通话  ${format(seconds)}` : busy ? '取消连接' : '开始语音对话'}
                  </button>
                  {call.blocked && (
                    <button className="secondary" onClick={() => voice.current?.play()}>
                      播放声音
                    </button>
                  )}
                </div>
                <small className="rate">
                  {call.message ||
                    (busy ? '挂断后，后台任务仍会继续' : localVoice ? `${native ? 'GX10 转写原话' : '语音委派'} → Pi · ${data.voiceModel} · 付费调用需确认` : '按秒计费 · $0.05 / 分钟 · 最低 15 秒')}
                </small>
              </div>
              {localVoice && active && <div className="liveAgent">
                <div className="row center">
                  <button className="chip" disabled={!editable || call.resetting || sending}
                    onClick={() => liveTask && editable && setEdit({ id: liveTask.id, text: editable.instruction })}>编辑重发</button>
                  <button className="chip" disabled={call.resetting || sending} onClick={() => control('停止')}>停止当前回复</button>
                  <button className="chip" disabled={call.resetting || sending} onClick={() => control('重置话题')}>重置话题</button>
                </div>
                {edit && <form className="voiceEdit" onSubmit={async e => {
                  e.preventDefault();
                  if (sending || !edit.text.trim() || call.resetting) return;
                  setSending(true);
                  const id = await act({ type: 'editVoice', id: edit.id, instruction: edit.text.trim() });
                  setSending(false);
                  if (id) setEdit(undefined);
                }}>
                  <label>请写完整请求，将替换当前话题并交给 Pi 执行。结果仅显示在此处。
                    <textarea autoFocus value={edit.text} maxLength={6000} rows={2}
                      onChange={e => setEdit({ ...edit, text: e.target.value })} />
                  </label>
                  <div className="row"><button className="secondary" disabled={sending || !edit.text.trim()}>按新原句执行</button>
                    <button type="button" className="plain" onClick={() => setEdit(undefined)}>取消</button></div>
                </form>}
                <small>{call.promptSource} · {native ? `转写 ${call.delegations ?? 0} 句${call.asrMs != null ? ` · ${call.asrMs} ms` : ''}` : `已收到 ${call.delegations ?? 0} 次委派`} · 已排队 {call.queuedSpeech ?? 0} · 已开始播放 {call.playedSpeech ?? 0}</small>
                <small>{liveTask ? `Pi · ${liveTask.rounds ? `${liveTask.model} · ${liveTask.rounds} 轮 · ` : ''}${basis(liveTask)}` : `${data.voiceModel} · ${native ? 'Pi 等待转写' : 'Pi 等待委派'} · ${searchReady ? '搜索可用' : '搜索未启用'}`}</small>
                {liveTask && <button className="liveResult" onClick={() => open(liveTask.id)}>
                  {liveTask.image && <img src={`/generated/${liveTask.id}.png`} alt="查看生成的图片" />}
                  {liveTask.result || liveTask.error || liveTask.partial || liveTask.progress || liveTask.instruction}
                </button>}
              </div>}
              {lines.length > 0 && (
                <div className="captions" aria-live="polite" ref={captions}>
                  {lines.map((l, i) => (
                    <p key={i}>
                      <b>{l.speaker}</b>
                      <span>{l.text}</span>
                    </p>
                  ))}
                </div>
              )}
            </section>
            <div className="composeArea">
              {pending.length > 0 ? (
                <div className="row warn">
                  语音委派缺少内容，请填写任务后发送
                  <button className="plain push" onClick={() => setPending((p) => p.slice(1))}>
                    <X />
                  </button>
                </div>
              ) : (
                <div className="shortcuts">
                  {shortcuts.map(([name, Icon, text]) => (
                    <button className="chip" key={name} onClick={() => fill(text)}>
                      <Icon />
                      {name}
                    </button>
                  ))}
                </div>
              )}
              <div className="composer">
                <textarea
                  ref={input}
                  maxLength={6000}
                  aria-label="任务指令"
                  value={draft}
                  placeholder={
                    data.model === 'local-demo'
                      ? '本地演练：输入任意文字测试时间工具'
                      : '输入任务，或粘贴需要处理的内容…'
                  }
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                />
                <div className="row">
                  <button className="modelLink" onClick={() => go('模型设置')}>
                    <Boxes />
                    {data.model === 'local-demo' ? '本地演练' : data.model}
                    <ChevronDown />
                  </button>
                  <small className="push">Enter 发送</small>
                  <button
                    aria-label="发送任务"
                    className="send"
                    disabled={!draft.trim() || sending}
                    onClick={() => void submit()}
                  >
                    <ArrowUp />
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="scrollPage">
            {task ? (
              <TaskDetail
                key={task.id}
                t={task}
                act={act}
                back={() => select('')}
                copy={(value) => fill('请根据以下结果继续处理：\n' + value)}
              />
            ) : page === '模型设置' ? (
              <Models data={data} act={act} />
            ) : page === '记忆管理' ? (
              <Memories data={data} act={act} />
            ) : page === '工具中心' ? (
              <Tools data={data} act={act} />
            ) : page === 'MCP 服务' ? (
              <Services data={data} act={act} />
            ) : (
              <>
                <div className="row">
                  <h3>
                    {page === '历史记录' ? '已归档任务' : '全部任务'} · {list.length}
                  </h3>
                  <button className="secondary push" onClick={() => fill('')}>
                    <Plus />
                    新建任务
                  </button>
                </div>
                {list.map((t) => (
                  <TaskRow key={t.id} t={t} open={() => select(t.id)} />
                ))}
                {!list.length && (
                  <div className="nothing">
                    <CircleCheck />
                    暂无任务记录
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </main>
      <Rail data={data} go={go} open={open} />
      {notice && (
        <div className="toast" role="alert">
          {notice}
          <button className="plain" onClick={() => tell('')}>
            <X />
          </button>
        </div>
      )}
      {approval && deferred !== approval.id && (
        <ApprovalDialog
          later={() => defer(approval.id)}
          key={approval.id}
          item={approval}
          task={data.tasks.find((t) => t.id === approval.taskId)?.instruction ?? ''}
          resolve={resolve}
        />
      )}
    </div>
  );
}
