import { localCall } from './localCall.js';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { loadLiveConfig } from './liveConfig.js';

export function createLiveProxy({
  localPort = 0,
  sessionKey = randomBytes(32).toString('hex'),
  fetchImpl = fetch,
  getConfig = loadLiveConfig,
  consumeTicket = () => false,
  staticHandler,
} = {}) {
  const origin = () => `http://127.0.0.1:${server.address()?.port}`;
  const trusted = (req) =>
    `http://${req.headers.host}` === origin() && req.headers['x-llada-instance'] === sessionKey;
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url === '/api/health' && req.method === 'GET') {
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ ok: true, protocol: 'webrtc' }));
      return;
    }
    if (!trusted(req)) return res.writeHead(403).end();
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ${origin().replace('http:', 'ws:')}; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    try {
      if (staticHandler) return await staticHandler(req, res);
      res.writeHead(404).end();
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  let active;
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/api/live' || !trusted(req) || req.headers.origin !== origin()) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const abort = new AbortController();
      let used = false, relay;
      const release = () => {
        abort.abort();
        if (active === ws) active = undefined;
      };
      const send = (payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      };
      const error = (message) => send({ type: 'error', message });
      ws.once('close', release);
      ws.once('error', release);
      ws.on('message', async (raw, binary) => {
        if (relay) {
          try { relay(raw, binary); } catch { error('无效的本地音频消息'); }
          return;
        }
        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return error('信令格式错误');
        }
        if (msg?.type === 'probe') return send({ type: 'ready' });
        const local = msg?.type === 'local';
        if (!local && (msg?.type !== 'offer' || typeof msg.sdp !== 'string' || !msg.sdp.trim()))
          return error('无效的 WebRTC 请求');
        if (used || active) return error('当前有通话正在进行');
        if (!consumeTicket(msg.ticket, local)) return error('通话未授权或已过期');
        used = true;
        active = ws;
        if (local) {
          relay = localCall(ws, abort.signal, message => { error(message); release(); ws.close(); }, msg.mode === 'native_asr');
          return;
        }
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(45000)]);
        let sent = false;
        try {
          const config = await getConfig({ signal });
          signal.throwIfAborted();
          sent = true;
          const response = await fetchImpl(`${config.baseUrl}/live/sessions`, {
            method: 'POST',
            signal,
            redirect: 'error',
            headers: { 'Content-Type': 'application/json', 'x-api-key': config.apiKey },
            body: JSON.stringify({
              session: {
                model: 'gpt-live-1.2',
                instructions:
                  'Reply briefly in the caller’s language. Delegate concrete desktop tasks to the client with the complete instruction. Do not claim success before confirmation. Report returned results briefly.',
                delegation: { type: 'client' },
              },
              transport: { type: 'webrtc', sdp: msg.sdp },
              max_duration_seconds: 300,
            }),
          });
          if (!response.ok) return error(`语音网关返回 HTTP ${response.status}，请核对配置和用量`);
          const data = await response.json();
          if (typeof data.transport?.sdp !== 'string' || !data.transport.sdp || !data.session?.id)
            return error('网关会话响应不完整，请核对用量');
          send({ type: 'answer', sdp: data.transport.sdp, sessionId: data.session.id });
        } catch {
          error(sent ? '语音网关未正常响应，请先核对用量' : '无法读取网关配置，请检查内网连接');
        }
      });
    });
  });
  server.listen(localPort, '127.0.0.1');
  return {
    server,
    origin,
    async close() {
      for (const client of wss.clients) client.terminate();
      wss.close();
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
    },
  };
}
