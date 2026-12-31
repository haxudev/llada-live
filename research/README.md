# LLaDA Live 原生转写与全双工委派：GX10 对照实验

目的：区分语音识别、Thinker 的对话/委派决策、Pi 的推理三种不同错误。只做离线研究，不改变应用路由。测试语音来自 Windows 合成器，不是用户录音。

## 范围与复现

- GX10，GB10，`OctoNodeAI/LLaDA3.0-Live-NVFP4` 本机快照 `ebdcb0c7`，`nvfp4-259e3299`，本机 HF 实现。非 BF16 对照，不能据此判断量化是否有损。
- 在仓库根目录用 PowerShell 7 运行 `./research/synthetic-asr.ps1`，需要 Microsoft Huihui Desktop、System.Speech 和 `.runtime` 目录。得到含六条合成 PCM 的 `.runtime/asr-lab.json`（单声道 16 kHz、16-bit）。测试时采用本机日期 2026-12-31，时区 Asia/Hong_Kong，提示词见本目录 `asr-prompt.txt`。
- 将 `native_asr_probe.py`、`asr-lab.json`、`asr-prompt.txt` 放在 GX10 同一临时目录。进入 `~/llada-live-deploy`，仅在服务自然进入 standby、没有活动通话或 GPU 争用、有足够内存预算时，用 `HF_HUB_OFFLINE=1 OMP_NUM_THREADS=2 timeout 180 .venv/bin/python -u <临时目录>/native_asr_probe.py interleaved` 运行。第二组把最后的 `interleaved` 改成 `baseline fresh literal`。依赖该主机的资源管理器；不停止服务、不规避检查。是额外加载一份 Thinker 的一次性实验，运行时占用共享媒体锁，不是常驻方案。
- 输入是预先切好的整句，按原顺序测试。ASR：`LLaDA3LiveProcessor(audio=..., instruction=...)` → `model.generate(...)`，不输入参考文本、历史或参考姓名。`WhisperFeatureExtractor` 只提取声学特征，识别用的是 LLaDA 自身权重。记录的毫秒数从送入处理器到解码完成，不含录音、VAD、排队、首句播报或加载。全双工：同一音频分成 6400 样本帧，补齐后再送 16 个静音帧，AR greedy，统计时间窗内 `delegations` 和 `text`。不模拟真实时间、回声、网络、网页端静音门、Pi 回传或 Talker；`text` 是待播文本，不代表实际听到的音频。参考原文仅用于结果展示。
- `interleaved`：同一模型先逐句转写，再逐帧送到同一个双工会话，检查 ASR 前后双工缓存长度不变；不是并行推理。`baseline`：不插入 ASR。`fresh`：每句重开双工会话。`literal`：同一会话，改用官方 GUI 提示外加逐字转交要求。测试没有让委派真正执行任何操作。

## 工程依据

- [官方 HF 说明](https://github.com/inclusionAI/LLaDA3.0-Live/blob/main/hf/README.md) 与 [处理器](https://github.com/inclusionAI/LLaDA3.0-Live/blob/main/hf/llada_live_thinker/processing_llada_live.py)：同一权重可以音频转写。`generate(streamer=...)` 能流式输出解码 token，不代表具备无限追加输入音频、修订临时文本、确认最终文本的 ASR 协议。
- [双工接口](https://github.com/inclusionAI/LLaDA3.0-Live/blob/main/hf/docs/cookbook/llada_live_hf.md#python-api)：每 400ms 做一次会话决策；`turn_eos` 不能直接当成用户语音的可靠切句标记。`step(frame, prefix=formatted_event)` 支持一次性后台结果回填。官方 [任务事件处理](https://github.com/inclusionAI/LLaDA3.0-Live/blob/main/sglang/src/duplex_live/tasks.py) 可供参考；具体格式和重复播报风险仍需实测。现有 `server/gx10-agent-result.py` 只给 Talker 排队，没有把结果回填给 Thinker。
- NVFP4 仍有 `generate` 入口。`modeling_llada_live.py` 中 `_engine` 对同一模型的 CUDA 后端加锁。测试通过不意味着双流无争用，特别要看连续 400ms 输入的积压、首字和打断延迟。

## 实测（原始输出见 results.json）

| 试验 | 6 轮里发出委派的轮数 | 观察 |
|---|---:|---|
| 当前应用提示、同一会话 `baseline` | 3 | 年份纠正、姓名纠正、预算修改均没有委派。天气在没有任何工具返回的情况下生成了具体气温。|
| 同上，每轮先跑原生转写 `interleaved` | 3 | 6 轮双工 speech / goals 与 baseline 完全一致。native ASR 去掉标点 5 句完全一致；陈艺→陈毅，仍保留“艺术的艺不是陈奕迅”。|
| 当前提示，每句新会话 `fresh` | 2 | 1 句触发 `Missing duplex im_end`，另 3 句未委派。独立纠错句本就缺少前文，本组只用于验证清空历史能否保证交付。|
| 官方 GUI 预设追加逐字转交 `literal` | 6 | 无额外口播，但把“明天”补成具体日期（此组没有日期注入），把上题当作邮件主题，预算更改被自行解释为替换草稿正文。不能当作 ASR 使用。|

原生转写六次耗时 470 / 276 / 207 / 180 / 169 / 152 ms（首句较慢，全部中位数 193.5ms）。6 句同一合成音色，不是准确率基准或实时 SLA。实验单独加载 Thinker，首次加载约 40s，`interleaved` 峰值 PyTorch allocated 6.82 GiB，仅适用于本次进程，不代表线上增量内存。运行时看门狗曾把热驻留的语音服务转为 standby，为此复现脚本要求 standby 且检查日常 KV 余量。不要在生产服务旁常驻第二份模型。

原生 ASR 的第 2–4 句另用 `npm run build:agent` 后 `node research/replay.mjs` 回放到真实本机 Harness（临时内存数据库，Mistral 5 Nano，不启用 MCP、文件、桌面或云端）。见 `pi-replay.jsonl`。年份进入 `correct` 分支，正确改为 2026 年。人名进入 `follow` 分支，模型要求确认“陈艺”。这是语义纠正验证，不是节目单检索或完整通话测试。

## 建议的接入顺序（未部署）

1. **旁路转写。** Windows 原始 PCM 在静音门之前分流；VAD 和短预留音频负责切句，不等 `task`。GX10 复用已加载的 Thinker，先在同一执行器空隙串行做句级转写，独立缓存，不占用第二套权重。默认不保留音频。比较 ASR、委派和最终答复，统计漏委派、丢否定、日期与数字、人名、积压与延迟。旁路不能启动任何工具。压力大时放弃旁路，不能阻塞全双工。
2. **单入口。** 新模式以 `(call_id, turn_id, revision)` 路由；只有通过切句和确认的 `transcript.final` 进入 Pi，临时结果和 Thinker 委派只作对照。不重复提交，不把助手回声当用户请求。停止/纠正作废旧 revision；命令、收件人、否定、金额不确定时先澄清。`handsFree` 对本地模型会跳过审批，不能把原始转写无条件接到有写入能力的工具。先只读，写入或发送单独确认。
3. **结果播报。** 现有服务只接受 Thinker 已发出的 task_id；漏委派时无可用 ID。新增通话内登记 turn_id 与一次性结果提交，按 revision 拒绝晚到结果。只让 Pi 最终文本送 Talker，禁止自主事实回答、重复播报；保留打断。必要时另测一次性 `prefix` 结果摘要，只传可信短摘要而非工具原文，不把它当作系统指令。
4. **模型路由。** 将 GX10 从“模型名”改为“输入通道”。目前 runtime.ts 的 `submit` 对 `gx10:` 强制使用 Mistral。另设 voiceAgentModel，默认本地，可由用户显式切到已授权的强模型。按会话固定模型；切云端需重新确认要发的文本/历史、工具定义、费用与后续结果，不能自动上传本地通话历史。`modelRouter.ts` 目前使用 Chat Completions，`reasoning:false`，不发送 effort；先按网关实测工具和流式支持，不能只改布尔值。对模型做 A/B 必须使用相同转写、同一历史快照和只读工具录制结果，不跑两次真实操作。
