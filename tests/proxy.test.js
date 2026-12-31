import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { createProxy } from '../server/createProxy.js';

const getPort = () => new Promise((resolve) => {
  const server = net.createServer();
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

const once = (emitter, event) => new Promise((resolve) => emitter.once(event, resolve));

async function startFakeModel(port, behavior = 'ready') {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
  });
  const starts = [];
  const audio = [];
  wss.on('connection', (socket) => {
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        audio.push(data);
        return;
      }
      const message = JSON.parse(data.toString());
      if (message.type === 'start') {
        starts.push(message);
        setTimeout(() => socket.send(JSON.stringify({ type: 'ready', session_id: 'test' })), behavior === 'ready' ? 20 : 100);
      }
      if (message.type === 'stop') socket.close();
    });
  });
  return {
    starts,
    audio,
    close: () => new Promise((resolve) => {
      for (const client of wss.clients) client.terminate();
      wss.close(() => server.close(resolve));
    }),
  };
}

test('proxy relays one start, binary PCM, JSON output and clean shutdown', async () => {
  const modelPort = await getPort();
  const proxyPort = await getPort();
  const tunnelPort = await getPort();
  const model = await startFakeModel(modelPort);
  const tunnelServer = net.createServer();
  await new Promise((resolve) => tunnelServer.listen(tunnelPort, '127.0.0.1', resolve));
  const tunnel = new EventEmitter();
  tunnel.pid = 12345;
  tunnel.exitCode = null;
  tunnel.signalCode = null;
  tunnel.kill = () => { tunnel.signalCode = 'SIGTERM'; return true; };
  const proxy = createProxy({
    localPort: proxyPort,
    tunnelPort,
    remotePort: modelPort,
    startTunnel: () => tunnel,
    connectWebSocket: (port, remotePort) => new WebSocket(`ws://127.0.0.1:${modelPort}/api/conversation`, {
      headers: { Host: `127.0.0.1:${remotePort}`, Origin: `http://127.0.0.1:${remotePort}` },
    }),
  });
  await once(proxy.server, 'listening');
  const browser = new WebSocket(`ws://127.0.0.1:${proxyPort}/api/conversation`);
  await once(browser, 'open');
  browser.send(JSON.stringify({ type: 'start', chunk_ms: 400 }));
  const pcm = Buffer.alloc(25600, 1);
  browser.send(pcm);
  const messages = [];
  browser.on('message', (data, isBinary) => messages.push({ data, isBinary }));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(model.starts.length, 1);
  assert.equal(model.audio.length, 1);
  assert.equal(model.audio[0].length, pcm.length);
  assert.equal(messages[0].data.toString(), '{"type":"ready","session_id":"test"}');
  browser.send(JSON.stringify({ type: 'stop' }));
  await once(browser, 'close');
  await proxy.close();
  await new Promise((resolve) => tunnelServer.close(resolve));
  await model.close();
  assert.equal(tunnel.signalCode, 'SIGTERM');
});
