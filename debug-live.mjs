import http from 'node:http';
import net from 'node:net';
import { WebSocket } from 'ws';
import { createLiveProxy } from './server/liveProxy.js';

const getPort = () => new Promise((resolve) => {
  const server = net.createServer();
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});
const once = (emitter, event) => new Promise((resolve) => emitter.once(event, resolve));
const modelPort = await getPort();
const proxyPort = await getPort();
const model = http.createServer();
await new Promise((resolve) => model.listen(modelPort, '127.0.0.1', resolve));
model.on('request', (request, response) => {
  console.log('MODEL REQUEST', request.url);
  let body = '';
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', () => {
    response.writeHead(201, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ session: { id: 'test-session' }, transport: { sdp: 'answer-sdp' } }));
  });
});
const proxy = createLiveProxy({
  localPort: proxyPort,
  getConfig: () => ({ apiKey: 'test-key', baseUrl: `http://127.0.0.1:${modelPort}` }),
});
await once(proxy.server, 'listening');
console.log('PROXY LISTENING', proxyPort);
const browser = new WebSocket(`ws://127.0.0.1:${proxyPort}/api/live`);
browser.on('open', () => {
  console.log('BROWSER OPEN');
  browser.send(JSON.stringify({ type: 'offer', sdp: 'offer-sdp', maxDurationSeconds: 300 }));
});
browser.on('message', (data) => console.log('BROWSER MESSAGE', data.toString()));
browser.on('error', (error) => console.log('BROWSER ERROR', error));
await new Promise((resolve) => setTimeout(resolve, 1000));
browser.terminate();
await proxy.close();
await new Promise((resolve) => model.close(resolve));
console.log('DONE');
