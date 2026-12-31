import { WebSocket } from 'ws';
import { config, startTunnel } from './config.js';
import { startMessage, nativeAsrStart } from './protocol.js';

export function localCall(client, signal, fail, native = false) {
  const { child } = startTunnel();
  let upstream, retry;
  let restarting = false, stopped = false;
  const timeout = setTimeout(() => stop('GX10 连接超时'), config.connectTimeoutMs);
  function stop(message) {
    if (stopped) return;
    stopped = true;
    clearTimeout(retry);
    clearTimeout(timeout);
    child.kill();
    upstream?.terminate();
    if (!signal.aborted) fail(message);
  }
  signal.addEventListener('abort', () => stop(), { once: true });
  child.once('exit', () => stop('GX10 SSH 隧道已断开'));
  child.once('error', () => stop('无法启动 SSH'));
  let log = '';
  child.stderr.on('data', function onTunnelLog(chunk) {
    log = (log + chunk).slice(-2048);
    if (signal.aborted || upstream || !log.includes(`Local forwarding listening on 127.0.0.1 port ${config.tunnelPort}.`)) return;
    child.stderr.off('data', onTunnelLog);
    child.stderr.resume();
    connect();
  });
  // GX10 keeps Thinker history per WebSocket. Replace only the upstream call;
  // the microphone, local ticket and SSH tunnel belong to the desktop session.
  function connect(attempt = 0) {
    if (stopped) return;
    const host = `127.0.0.1:${config.remotePort}`;
    const ws = upstream = new WebSocket(`ws://127.0.0.1:${config.tunnelPort}/api/conversation`, {
      headers: { Host: host, Origin: `http://${host}` },
    });
    ws.on('open', () => {
      clearTimeout(timeout);
      ws.send(native ? nativeAsrStart() : startMessage());
    });
    ws.on('error', () => { if (ws === upstream) stop('无法连接 LLaDA Live'); });
    ws.on('close', code => {
      if (ws !== upstream || stopped) return;
      // The worker can still be parking the previous call.
      if (restarting && code === 1013 && attempt < 12) {
        retry = setTimeout(() => connect(attempt + 1), 500);
      } else stop(native && code === 1011 ? 'GX10 原生转写不可用，请检查服务版本或选择旧版委派' : '本地通话已结束');
    });
    ws.on('message', (data, binary) => {
      if (ws !== upstream || binary || client.readyState !== WebSocket.OPEN) return;
      if (restarting) {
        try {
          if (JSON.parse(data.toString()).type === 'ready') restarting = false;
        } catch { return stop('GX10 重置响应无效'); }
      }
      client.send(data.toString());
    });
  }
  return (data, binary) => {
    if (upstream?.readyState !== WebSocket.OPEN) return;
    if (binary && data.length === 25600) upstream.send(data);
    if (binary) return;
    const msg = JSON.parse(data.toString());
    if (msg?.type === 'reset_context' && !restarting) {
      restarting = true;
      const previous = upstream;
      upstream = undefined;
      previous.once('close', () => connect());
      previous.close();
      return;
    }
    if (msg?.type === 'interrupt') upstream.send(JSON.stringify({ type: 'interrupt' }));
    if (msg?.type === 'playback') upstream.send(data.toString());
    if (msg?.type === 'agent_result' && typeof msg.text === 'string' && msg.text.length <= 1200)
      upstream.send(JSON.stringify({ type: 'agent_result', task_id: msg.task_id, text: msg.text }));
  };
}
