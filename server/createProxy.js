import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import { config, sshTunnelArgs } from './config.js';

export function createProxy(options = {}) {
  const localPort = options.localPort ?? config.localPort;
  const tunnelPort = options.tunnelPort ?? config.tunnelPort;
  const remotePort = options.remotePort ?? config.remotePort;
  const sshHost = options.sshHost ?? config.sshHost;
  const startTunnel = options.startTunnel ?? ((port) => spawn('ssh', sshTunnelArgs({ localPort: port }).map((arg) =>
    arg === config.sshHost ? sshHost : arg), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }));
  const connectTimeoutMs = options.connectTimeoutMs ?? config.connectTimeoutMs;
  const connectWebSocket = options.connectWebSocket ?? ((port, remotePort) => new WebSocket(`ws://127.0.0.1:${port}/api/conversation`, {
    handshakeTimeout: connectTimeoutMs,
    headers: { Host: `127.0.0.1:${remotePort}`, Origin: `http://127.0.0.1:${remotePort}` },
  }));
  let tunnel;
  let upstream;
  let browser;
  let starting = false;

  const server = http.createServer((request, response) => {
    if (request.url === '/api/health') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 131072 });

  function stopUpstream() {
    if (!upstream) return;
    if (upstream.readyState === WebSocket.CONNECTING) upstream.terminate();
    else if (upstream.readyState < WebSocket.CLOSING) upstream.close();
    upstream = undefined;
  }

  function waitForTunnel(child) {
    return new Promise((resolve, reject) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        reject(new Error('SSH 隧道不可用'));
        return;
      }
      const timer = setTimeout(() => reject(new Error('SSH 隧道连接超时')), connectTimeoutMs);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        reject(new Error(`SSH 隧道退出：${signal || code}`));
      });
      if (child.pid) {
        clearTimeout(timer);
        resolve();
      } else {
        setTimeout(() => { clearTimeout(timer); resolve(); }, 500);
      }
    });
  }

  async function connectUpstream() {
    if (starting) throw new Error('模型正在唤醒，请稍候');
    if (upstream?.readyState === WebSocket.OPEN) return;
    starting = true;
    try {
      if (!tunnel || tunnel.exitCode !== null || tunnel.signalCode !== null) {
        tunnel = startTunnel(tunnelPort);
      }
      await waitForTunnel(tunnel);
      const socket = connectWebSocket(tunnelPort, remotePort);
      upstream = socket;
      socket.on('message', (data, isBinary) => {
        if (browser?.readyState === WebSocket.OPEN) browser.send(data, { binary: isBinary });
      });
      socket.on('close', (code, reason) => {
        const validCode = code >= 1000 && code <= 4999 && ![1004, 1005, 1006, 1015].includes(code) ? code : 1011;
        if (browser?.readyState === WebSocket.OPEN) browser.close(validCode, reason.toString().slice(0, 120));
        if (upstream === socket) upstream = undefined;
      });
      socket.on('error', (error) => {
        if (browser?.readyState === WebSocket.OPEN) browser.close(1011, 'Model connection failed');
      });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('模型连接超时')), connectTimeoutMs);
        socket.once('open', () => { clearTimeout(timer); resolve(); });
        socket.once('error', (error) => { clearTimeout(timer); reject(error); });
      });
      // The browser sends start after its own socket opens. The proxy only relays it.
      return;
    } catch (error) {
      stopUpstream();
      throw error;
    } finally {
      starting = false;
    }
  }

  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/api/conversation') { socket.destroy(); return; }
    if (browser && browser.readyState < WebSocket.CLOSING) {
      socket.write('HTTP/1.1 409 Conflict\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      browser = ws;
      const pending = [];
      ws.on('message', (data, isBinary) => {
        if (upstream?.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
        else if (upstream?.readyState === WebSocket.CONNECTING) pending.push([data, isBinary]);
      });
      ws.on('close', () => {
        if (browser === ws) browser = undefined;
        stopUpstream();
      });
      ws.on('error', stopUpstream);
      connectUpstream().then(() => {
        for (const [data, isBinary] of pending.splice(0)) {
          if (upstream?.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
        }
      }).catch((error) => ws.close(1013, error.message.slice(0, 120)));
    });
  });

  server.listen(localPort, '127.0.0.1');
  return {
    server,
    close() {
      if (browser && browser.readyState < WebSocket.CLOSING) browser.close();
      stopUpstream();
      if (tunnel && tunnel.exitCode === null && tunnel.signalCode === null) tunnel.kill('SIGTERM');
      return new Promise((resolve) => {
        for (const client of wss.clients) client.terminate();
        server.close(() => resolve());
      });
    },
  };
}
