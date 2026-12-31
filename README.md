# LLaDA Live · 桌面智能工作台

Windows 项目内启动的 Electron 应用。React 负责工作台和 WebRTC，Node 主进程承载 Pi Agent Core、Pi AI、SQLite 和 MCP 客户端；Windows 工具在独立 stdio 进程中运行。没有浏览器入口，无需启动旧的 Vite 代理或 SSH 隧道。

## 启动

建议使用 Node.js 22.24 或更新的兼容版本（Pi 要求至少 22.19），Windows PowerShell 5.1 和桌面交互会话。

```powershell
cd D:\agi-project\llada-live
npm ci       # 首次安装，或锁文件变更后
npm start    # npm run dev 等价；编译后台与前端，再打开桌面窗口
```

打开应用不会连接付费模型，不会自动打开麦克风或读取工作目录。右上角的「本地服务在线」只代表本机健康检查和 WebSocket 探测成功，不是远程网关状态。点击可再次探测。关闭最后一个窗口会退出后台。再次启动将聚焦已有窗口。

## 先免费验收

1. 在「模型设置」选择「本地演练」，回到「语音助手」输入任意文字并发送。该模式固定调用 `current_time`，用真实 Pi 工具循环验证任务、步骤和结果，不会执行输入内容，也不是本地大模型。切回 `gpt-61-terra` 才能执行通用任务。
2. 在「MCP 服务」连接 Windows Desktop，可查看 9 个工具。到「工具中心」为需要的应用单独授权。连接本身不读取窗口文本。可授权记事本、计算器、文件资源管理器。只支持 UI Automation 可见控件，部分系统版本或高权限窗口可能不支持。记事本只写入空白编辑器并回读，不自动保存。快捷键限 Ctrl+A、Ctrl+F、Esc；不提供任意命令执行。
3. 「工具中心」→「授权目录」选择资料目录。仅对本次运行有效。任务通过相对路径访问授权目录，隐私文件、链接、设备路径和部分系统目录不开放。文本最多 1 MB，每次最多返回 10000 字符，搜索范围有上限。创建、覆盖与移动限 Markdown、TXT、CSV、JSON，本地 Mistral 可自主操作。移动使用同卷无覆盖操作；异常时请核对两处文件，勿重复执行。
4. 在「MCP 服务」添加自己的服务，连接后逐个启用工具。Stdio 使用可信可执行文件的绝对路径和逐行参数（如 `node.exe` 和服务脚本的绝对路径），不使用命令行外壳。Streamable HTTP 使用 HTTPS 或本机 HTTP，不在 URL 或参数中填写密码、密钥和令牌。配置存本机，外部服务重启后需重新连接并启用。外部 MCP 进程具有当前用户权限，不受应用文件工具的目录限制，只连接可信服务。

## 真实调用（按需、自行确认）

- 文字任务无需语音会话。默认 `mistral-5-nano`（保留已保存的模型选择），可手动改为 `gpt-63-astra`、`gpt-6-luna`。模型设置对新任务生效，不自动升级或重试。以下确认流程只针对云端模型。先确认该任务的指令、记忆、外部工具定义和调用上限；主动追加的指令发给同一任务。读取文件、控件或 MCP 返回内容后，发送给模型前单独预览。操作审批与数据发送审批彼此独立。可暂缓后从铃铛处理。
- 云端语音开始前有独立的麦克风与费用确认；授权后才建立 `gpt-live-1.2` 会话。时长上限 300 秒，参考价 $0.05/分钟，最低 15 秒，静音仍计时。发送 `session.close` 后等待 `session.closed` 最多 15 秒，不累加快照。网络异常时请先核对用量。模型费用只显示提供商报告的金额，未报告不视为零。
- Live 通过 `oai-events` 发送 `session.delegation.created`。仅明确委派才创建任务；缺少指令时要求人工填写，零散字幕不触发任务。使用语音会话 ID + 委派 ID 去重。任务完成后，原通话仍在线时可预览并同意通过 `session.thinking.append` 回传摘要，实际播报取决于网关。否则使用本机通知和任务面板。
- 同时最多 2 个任务，Windows 工具串行。单任务最多 20 轮模型调用、10 分钟运行时间，等待审批不计时。挂断不取消任务。取消不能撤销已经执行的操作。「后台任务」可追加、取消或核对后恢复。重启恢复依据原指令、追加内容和步骤摘要重新规划，不恢复原审批、不自动重放写操作；请先重新授权目录和工具并核对已产生的效果。
- 配置来源：优先使用 `LLADA_API_KEY` 和 `LLADA_OPENAI_BASE_URL`（默认 `https://api.haxu.dev/openai/v1`）；未指定项目配置时可使用成对的 `OPENAI_API_KEY` 与 `OPENAI_BASE_URL`。未提供直连凭据时，从 `LLADA_MODEL_CONFIG_URL`（默认项目内网 YAML）按需读取。YAML 的 OpenAI 地址必须与预期网关一致。默认内网配置使用明文 HTTP，建议改为受信 HTTPS 或安全注入环境变量。应用不自动加载 .env。不要提交、记录或在聊天中粘贴密钥。
- `%APPDATA%\llada-live\workbench.sqlite`（Electron userData）保存任务指令、追加内容、结果、引用、步骤、设置和主动保存的记忆。数据库未加密；输入和模型答案可能包含敏感内容。原始音频、实时字幕、屏幕截图、审批预览、原始工具返回和 API 密钥不作为历史保存。应用不自动采集屏幕。

## 本地验证

```powershell
npm run typecheck
npm test          # 合成文件、模拟 OpenAI SSE / Live、两种 MCP、拒绝与恢复；Windows 会短暂显示隔离测试编辑框
npm run build
npm run smoke     # 独立临时配置：沙箱内 React、IPC、WebSocket、演练和 Windows MCP 发现，自动退出
```

测试不使用真实网关或私人文件。真实模型工具调用、语音播报、真实业务 MCP、实际设备麦克风和具体应用版本的操作，须分别在允许的环境中联调。若提示 SQLite experimental，这是当前 Node 的实验特性提示。

## 本地语音和联网搜索

- 默认「LLaDA 原生 ASR · Pi 直连」：用户说话 → GX10 上的 WebRTC VAD 切句 → 已加载的 LLaDA Thinker 原生转写 → `transcript.final` → 桌面 Pi Agent（Mistral 5 Nano）→ Talker 播报。每次通话使用新的 `gx10:asr:` 会话。没有独立 ASR 模型，不调用 Thinker 双工对话或委派决策。识别有误时请用「编辑重发」。正式任务及其文字转写和回答按现有规则保存在本机 SQLite，服务不保存麦克风录音。
- 麦克风每 400 ms 发送一块音频，服务按 20 ms 帧判断语音，连续约 600 ms 非语音后转写，单句最多约 22 秒。超长、空白或达到生成上限时不提交，提示重说。不要在一句否定或纠正中间长时间停顿。确认有效插话后可打断正在播放的音频；检测到声音本身不会取消尚在生成的回复。每个转写 ID 独立接收一次回复，等待或播报期间的短附和不会抢占播报；停止后台任务请说“停止”或点击「停止当前回复」。建议使用耳机以减少回声。
- 还可选「LLaDA Live · 旧版委派」或 GPT Live 1.2。新模式要求 GX10 支持 `native_asr`，不支持时不会静默改为旧版。旧版仍使用 preview 任务。请先确保 `ssh -o BatchMode=yes gx10` 可用。可通过进程环境变量 `LLADA_SSH_HOST`、`LLADA_REMOTE_PORT`、`LLADA_TUNNEL_PORT` 覆盖默认值 `gx10`、`18884`、`18885`。
- 本地语音授权后会尝试连接 NUC。也可在 MCP 服务中连接「NUC · SearXNG」即可启用 `web_search`，本地 Mistral 调用时无需确认。仅在可信局域网使用：服务通过 HTTP 访问 NUC 的 `/mcp/search`，密钥优先读取 `NUC_SEARCH_KEY`，否则连接时从内网 MODEL_SERVE.yaml 的 NUC LAN 配置读取。不会把密钥写入服务设置。


### 免确认执行和语音回传

原生 ASR 模式仅本机时间、内置 NUC 搜索和本地模型交互走免确认路径；文件写入、桌面操作及其他 MCP 调用按审批规则处理，非公开工具结果发回模型前需确认。旧版委派和独立文字任务使用 Pi + Mistral 5 Nano 时，已启用的工具可直接操作已授权的目录和应用，工具结果会发给 GX10，不逐次询问。请只启用可信服务。云端模型保留费用和数据确认。通话结束后任务继续，但不会把回复送到下一通电话。

GX10 需支持 `ready.agent_result`。`server/gx10-agent-result.py` 是针对当前部署版本的扩展安装脚本，默认仅检查源码兼容性；在空闲时使用 `--install` 后重启用户级 llada-live 服务。原文件保存在同目录 `serve_web.py.before-agent-result`。扩展只接受本通话已发出的任务 ID，每个结果只入队一次。回复由 Talker 直接朗读，不写入 Thinker 的对话记忆。

### Conversation Harness V2（本地 GX10）

- Pi 按正常的多轮对话理解闲聊、问答、追问、改口与重复提问，不根据关键词或两次内容相同硬编码回复。仅按通话和事件 ID 防止网络重发。明确的停止和重置仍作为通话控制。界面的“已排队”表示 GX10 已接收播报文本，“已开始播放”表示 Electron 的 Web Audio 已播放完该段的第一个音频缓冲区，不代表设备音量一定正常。
- 语音始终听错时，点「编辑重发」，编辑为**完整请求**后提交。会停止旧任务、重建 Thinker 并让 Pi 按新原句处理。结果在界面显示，不伪造 GX10 播报 ID。下方常规输入框仍是独立任务。
- 「停止当前回复」停止本通话的未完成任务和语音播报；「重置话题」还会清空当前会话短期上下文，保留历史记录、长期记忆和已授权工具。已执行操作不能撤销。重建时暂停向 GX10 发送麦克风数据，等界面提示后再说话。
- 每个本地通话按顺序执行；只传最近六轮当前话题的 user/assistant 消息，不回放工具调用。切换话题可先说“重置话题”。不影响其他通话、独立文字任务或云端语音。


### 原生 ASR 服务部署与测试

GX10 上 `~/llada-live-deploy/hf/serve_web.py` 的前提是已有 `agent_result` 扩展。仓库 `server/gx10` 保存新增模块、补丁和 VAD 依赖版本。只在 `/health` 确认 `active=false`、`waking=false` 且空闲时部署或回退。保留原 `hf/serve_web.py.before-native-asr`，不要再次覆盖备份。部署时将 `native_asr.py` 放入 `hf/`，用服务虚拟环境 `pip install --only-binary=:all: --no-deps --target hf/vad -r <vad-requirements.txt路径>` 独立安装 VAD，从 `~/llada-live-deploy` 检查并应用 `patch -p1 < <serve_web.patch路径>`，重启用户服务 `llada-live.service`。仅需回退交互行为时直接选旧模式，无需操作服务。完全回退前检查 diff，确认无其他修改后恢复备份并在空闲时重启。

- 本机：`npm test`、`npm run build`、`npm run smoke`。GX10：在部署根目录用 `PYTHONPATH=hf .venv/bin/python -B <test_native_asr.py路径>`。
- 真机测试：先 `npm run build:agent` 并用 PowerShell 7 运行 `./research/synthetic-asr.ps1`。`node research/native-live.mjs` 验证三轮合成语音、纠正和音频回传；加 `--search` 会联网查询上海天气。只在语音服务空闲时运行，会占用通话通道。不打开麦克风或操作桌面。

- 播报回归：`node research/native-live.mjs --overlap` 验证下一段转写结束后上一条回复仍可合成；`./node_modules/.bin/electron.cmd research/web-audio-check.mjs` 用静音输出验证 GX10 → Electron 实际渲染的非零音频和播放确认。这两项也需要合成样本与空闲的 GX10。
